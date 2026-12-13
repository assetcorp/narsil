package index

import (
	"context"
	"sync"

	"github.com/assetcorp/narsil/packages/go/engine/internal/core"
	"github.com/assetcorp/narsil/packages/go/engine/internal/index/analysis"
	"github.com/assetcorp/narsil/packages/go/engine/internal/index/cursor"
	"github.com/assetcorp/narsil/packages/go/engine/internal/index/query"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
	"github.com/assetcorp/narsil/packages/go/engine/internal/text"
)

type MergeSource struct {
	Index        *Index
	Identity     string
	Search       model.SearchTarget
	Params       model.QueryParams
	PhraseReady  func() error
	Attach       func(context.Context, *model.Hit) error
	RestrictPins bool
	Analysis     []any
	Stale        bool
	Space        string
	HasSpace     bool
	Adapter      int
}

type mergeTarget struct {
	MergeSource
	position  int
	reverse   map[string]string
	q         *preparedQuery
	pass      *analysis.Pass
	plan      *searchPlan
	views     []*query.View
	documents *documentLookup
	accepted  vectorAcceptance
	rerank    rerankPlan
	count     int
}

type candidate struct {
	scoredHit
	source *mergeTarget
	key    []text.SortValue
	pinned bool
}

type mergedSearch struct {
	ctx                               context.Context
	options                           model.MergeOptions
	targets                           []*mergeTarget
	workspace                         *core.Workspace
	page                              cursor.MergedCursor
	limit, offset, needed, countDepth int
	depth                             model.Optional[int]
	hybrid, vector, positional        bool
	fusion                            query.FusionSettings
	remaining, memory                 int
	response                          int
	result                            model.MergedResult
	facets                            map[string][]model.FacetResult
	reducers                          [][]reducerRow
	pins                              []uint64
	pinned                            []candidate
	uncut                             []candidate
	counts                            core.MergeCounts
}

func MultiWorkExceeded() error {
	return narsilerr.New(narsilerr.CodeSearchWorkCapExceeded, "The multi-search exceeds the work limit", nil)
}

func incompatible(message string) error {
	return narsilerr.New(narsilerr.CodeSearchInvalidMode, message, nil)
}

func badCursor() error {
	return narsilerr.New(narsilerr.CodeSearchInvalidCursor, "The cursor does not match this merged search", nil)
}

func badField(path string) error {
	return narsilerr.New(narsilerr.CodeSearchInvalidField, "Ambiguous or incompatible field "+quoted(path), nil)
}

func multiMemoryExceeded() error {
	return narsilerr.New(narsilerr.CodeTooManyRequests, "The merged search exceeds the memory limit", nil)
}

func (m *mergedSearch) reserve(count, bytes int) error {
	if count < 0 || count > m.remaining {
		return MultiWorkExceeded()
	}
	if bytes < 0 || bytes > m.memory {
		return multiMemoryExceeded()
	}
	m.remaining -= count
	m.memory -= bytes
	return m.ctx.Err()
}

func Merge(ctx context.Context, sources []MergeSource, options model.MergeOptions, maxWindow int, scorer RerankScorer, unlock func()) (model.MergedResult, error) {
	m := &mergedSearch{ctx: ctx, options: options, remaining: model.MaxMultiCandidates, memory: model.MaxMultiMemoryBytes, response: model.MaxMultiResponseBytes, facets: map[string][]model.FacetResult{}}
	if err := m.prepare(sources, maxWindow); err != nil {
		return model.MergedResult{}, err
	}
	workspace, err := core.AcquireWorkspace()
	if err != nil {
		return model.MergedResult{}, err
	}
	defer workspace.Release()
	m.workspace = workspace
	work := query.NewWork(ctx, sources[0].Index.settings.SearchWorkCap)
	defer work.Close()
	var releases []func()
	release := sync.OnceFunc(func() {
		for i := len(releases) - 1; i >= 0; i-- {
			releases[i]()
		}
		unlock()
	})
	defer release()
	if err := m.open(work, &releases); err != nil {
		return model.MergedResult{}, stoppedSearchFailure(ctx, err)
	}
	if err := m.execute(release, scorer); err != nil {
		return model.MergedResult{}, stoppedSearchFailure(ctx, err)
	}
	return m.result, ctx.Err()
}

func (m *mergedSearch) open(work *query.Work, releases *[]func()) error {
	var parts []uint64
	for _, s := range m.targets {
		if err := m.ctx.Err(); err != nil {
			return err
		}
		pinned, unpin, err := s.Index.Pin(m.ctx)
		if err != nil {
			return err
		}
		*releases = append(*releases, unpin)
		s.q.ctx, s.q.work = pinned, work
		if err := s.Index.openReads(s.q, groupFieldsOf(&s.q.params)); err != nil {
			return err
		}
		*releases = append(*releases, s.q.reads.release)
		s.documents = newDocumentLookup(s.Index, s.q.reads.reading)
		if s.plan != nil {
			s.plan.work, s.plan.filters = work, s.q.filters
		}
		for _, snapshot := range s.q.reads.reading.Snapshots {
			count := snapshot.Count()
			s.count += count
		}
		if s.q.vectorOnly || s.q.hybrid {
			keep := s.vectorLimit(m)
			if err := m.reserve(keep, keep*240); err != nil {
				return err
			}
		}
		if s.views, err = s.q.reads.views.all(); err != nil {
			return err
		}
		parts = append(parts, uint64(len(s.views)))
		m.result.AnalysisStale = m.result.AnalysisStale || s.Stale
	}
	total, err := sumParts(parts)
	if err != nil {
		return err
	}
	m.result.Coverage = model.QueryCoverage{TotalPartitions: total, QueriedPartitions: total}
	if m.options.Ranking == model.Score {
		return m.sharedStatistics()
	}
	return nil
}

func (m *mergedSearch) prepare(sources []MergeSource, maxWindow int) error {
	opts := &m.options
	m.limit, m.offset = cursor.ClampLimit(opts.Limit), cursor.ClampOffset(opts.Offset)
	if err := cursor.RequireWithinResultWindow(m.limit, m.offset); err != nil {
		return err
	}
	if _, err := cursor.SortSignatureOf(opts.Sort); err != nil {
		return err
	}
	paths := len(opts.Facets) + len(opts.Sort)
	if opts.Group != nil {
		paths += len(opts.Group.Fields)
	}
	if opts.Rerank != nil {
		paths += len(opts.Rerank.Fields)
	}
	if err := m.reserve(paths*len(sources), paths*len(sources)*128); err != nil {
		return err
	}
	if len(opts.Sort) > 0 {
		if opts.Ranking != "" || opts.Rerank != nil {
			return incompatible("A sorted search cannot set ranking or rerank")
		}
	} else if opts.Ranking == "" {
		opts.Ranking = model.Score
	}
	if opts.Ranking == model.Rank {
		opts.K = model.Some(opts.K.Or(query.DefaultRankConstant))
	}
	depth, fixed, err := fixedHybridDepth(opts.Hybrid)
	if err != nil {
		return err
	}
	if fixed {
		m.depth = model.Some(depth)
	}
	if m.fusion, err = resolveHybridFusion(opts.Hybrid); err != nil {
		return err
	}
	searches := make([]model.SearchTarget, len(sources))
	identities := make([]string, len(sources))
	seen := map[string]bool{}
	keyword := false
	fields := map[string]string{}
	for i, source := range sources {
		if err := m.ctx.Err(); err != nil {
			return err
		}
		if seen[source.Identity] {
			return narsilerr.New(narsilerr.CodeConfigInvalid, "A merged search repeats an index identity", nil)
		}
		seen[source.Identity] = true
		s := &mergeTarget{MergeSource: source, position: i}
		if err := s.prepare(m, fields, maxWindow); err != nil {
			return err
		}
		keyword = keyword || s.plan != nil
		m.vector = m.vector || s.q.vectorOnly || s.q.hybrid
		searches[i], identities[i] = s.Search, s.Identity
		m.targets = append(m.targets, s)
	}
	m.hybrid = keyword && m.vector
	if m.hybrid && len(opts.Sort) > 0 || !m.hybrid && opts.Hybrid != nil {
		return incompatible("Hybrid fusion needs keyword and vector rankings without a sort")
	}
	binding, err := cursor.MergedBinding(searches, identities, *opts)
	if err != nil {
		return err
	}
	m.page.Binding = binding
	if encoded, set := opts.SearchAfter.Get(); set {
		if m.hybrid && !fixed && opts.Rerank == nil {
			return badCursor()
		}
		m.page, err = cursor.DecodeMerged(encoded, binding, len(sources), len(opts.Sort), len(opts.Pinned))
		if err != nil {
			return err
		}
		if !m.anchorFits() {
			return badCursor()
		}
	}
	if err := m.compatible(); err != nil {
		return err
	}
	m.positional = m.vector || opts.Ranking == model.Rank || opts.Rerank != nil
	if m.positional {
		if _, err := vectorFetchDepth(m.limit, m.offset, m.page.Depth); err != nil {
			return err
		}
	}
	if fixed {
		if err := requireWithinHybridDepth(m.page.Depth, m.offset, depth); err != nil {
			return err
		}
	}
	limits := core.MergeLimits{
		Depth: uint64(m.page.Depth), Offset: uint32(m.offset), Limit: uint32(m.limit), Window: cursor.ResultWindow,
		Positional: m.positional, Hybrid: m.hybrid, Fixed: uint32(m.depth.Or(0)), Pins: uint32(len(opts.Pinned)),
	}
	if opts.Rerank != nil {
		limits.Rerank = uint32(m.targets[0].rerank.window)
	}
	m.needed, m.countDepth, err = core.MergedDepths(limits)
	if err != nil {
		return totalFailure(err)
	}
	units := 0
	for _, s := range m.targets {
		if s.q.hybrid || s.q.vectorOnly {
			units += min(m.needed, cursor.ResultWindow)
		}
		if s.plan == nil {
			continue
		}
		units += min(m.needed, cursor.ResultWindow)
		s.plan.needsAll = opts.Group != nil || len(opts.Sort) > 0 || !m.hybrid && (len(opts.Pinned) > 0 || !m.positional && m.page.Anchor != "")
		s.plan.maxResults = m.needed
	}
	if units > model.MaxMultiCandidates {
		return MultiWorkExceeded()
	}
	return m.reserve(len(opts.Pinned), len(opts.Pinned)*256)
}
