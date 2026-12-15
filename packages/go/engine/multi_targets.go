package engine

import (
	"context"
	"slices"
	"strings"
	"sync"

	"github.com/assetcorp/narsil/packages/go/engine/internal/index"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
)

type mergedEntry struct {
	entry  *indexEntry
	bound  queryEmbedding
	raw    []float32
	source index.MergeSource
}

func (n *Narsil) mergeTarget(ctx context.Context, target SearchTarget, previous []mergedEntry) (mergedEntry, error) {
	entry, release, err := n.acquireContext(ctx, target.Index)
	if err != nil {
		return mergedEntry{}, err
	}
	entry, release, params, options, err := n.prepareSearch(ctx, target.Index, entry, release, target.Query)
	if err != nil {
		return mergedEntry{}, err
	}
	if misplaced(params) {
		release()
		return mergedEntry{}, multiInvalid("The search hook must put shared options in merge")
	}
	if n.plugins.hasHook(hookBeforeSearch) {
		remaining := MaxMultiInputBytes
		if !model.MultiFits(params, &remaining) {
			release()
			return mergedEntry{}, index.MultiWorkExceeded()
		}
	}
	adapter, err := entry.queryEmbedderFor(params)
	if err != nil {
		release()
		return mergedEntry{}, err
	}
	entry.maintenance.Add(1)
	release()
	target.Query = params
	var raw []float32
	if adapter != nil {
		if err := ctx.Err(); err != nil {
			entry.maintenance.Add(-1)
			return mergedEntry{}, err
		}
		for _, prior := range previous {
			v := prior.source.Search.Query.Vector
			if v != nil && v.Text == params.Vector.Text && sameEmbedder(adapter, prior.bound.adapter) {
				raw = prior.raw
				break
			}
		}
		if raw == nil {
			raw, err = embedQueryText(ctx, adapter, params.Vector)
			if err != nil {
				entry.maintenance.Add(-1)
				return mergedEntry{}, err
			}
			if entry.embedding.dimensions < adapter.full {
				raw = slices.Clone(raw)
			}
		}
		params, err = resolveQueryVector(params, raw, entry.embedding.dimensions)
		if err != nil {
			entry.maintenance.Add(-1)
			return mergedEntry{}, err
		}
		if entry.embedding.dimensions == adapter.full {
			raw = params.Vector.Value
		}
	}
	bound := queryEmbedding{boundAdapter: boundAdapter{entry: entry, adapter: adapter}, params: params}
	return mergedEntry{entry: entry, bound: bound, raw: raw, source: index.MergeSource{
		Search: target, Params: params, PhraseReady: options.PhraseReady, RestrictPins: n.plugins.hasHook(hookBeforeSearch),
	}}, nil
}

func (n *Narsil) bindSource(item *mergedEntry, prior []mergedEntry) error {
	entry, s := item.entry, &item.source
	slot, current := n.slotOf(entry.name)
	if slot == nil || entry.retired || current != entry || !item.bound.fits(entry) {
		return narsilerr.New(CodeMultiSearchNotReady, "An index changed while preparing the merged search", nil)
	}
	slot.mu.Lock()
	s.Identity = slot.identity
	slot.mu.Unlock()
	s.Index = entry.index()
	s.Stale = entry.analysisIsStale()
	settings := entry.currentAnalysis()
	settings.generation = 0
	cfg := entry.currentConfig()
	s.Analysis = []any{settings}
	if len(cfg.Synonyms) != 0 {
		s.Analysis = append(s.Analysis, cfg.Synonyms)
	}
	if settings.customCode && !settings.tokenizer.IsSet() && !settings.stopWords.IsSet() {
		s.Analysis = append(s.Analysis, cfg.Tokenizer, cfg.StopWords)
	}
	if v := s.Params.Vector; v != nil {
		s.Space, s.HasSpace = n.config.VectorSpaces[entry.name][v.Field]
		if cfg.Embedding != nil {
			if item.bound.adapter == nil {
				item.bound.adapter = entry.embedding.adapter()
			}
			if _, ok := cfg.Embedding.Fields[v.Field]; ok && item.bound.adapter != nil {
				s.Adapter = len(prior) + 1
				for _, p := range prior {
					if p.source.Adapter != 0 && sameEmbedder(item.bound.adapter, p.bound.adapter) {
						s.Adapter = p.source.Adapter
						break
					}
				}
			}
		}
	}
	fields := entry.vectorFieldsOf(s.Params.Document)
	if !fields.none() {
		s.Attach = func(ctx context.Context, hit *model.Hit) error {
			return entry.attachVectorsUnder(ctx, hit.Document, hit.ID, fields)
		}
	}
	return nil
}

func observedHits(hits []IndexedHit, name string) []Hit {
	var local []Hit
	for _, hit := range hits {
		if hit.Index == name {
			local = append(local, hit.Hit)
		}
	}
	return local
}

func (n *Narsil) mergeSearches(ctx context.Context, request MultiQuery) (MergedResult, error) {
	var merge MergeOptions
	if request.Merge != nil {
		merge = *request.Merge
	}
	entries := make([]mergedEntry, 0, len(request.Searches))
	locks := make([]*indexEntry, 0, len(request.Searches))
	for _, target := range request.Searches {
		if err := ctx.Err(); err != nil {
			return MergedResult{}, err
		}
		item, err := n.mergeTarget(ctx, target, entries)
		if err != nil {
			if merge.SearchAfter.IsSet() && narsilerr.CodeOf(err) == narsilerr.CodeIndexNotFound {
				return MergedResult{}, narsilerr.New(narsilerr.CodeSearchInvalidCursor, "The cursor index is unavailable", nil)
			}
			return MergedResult{}, err
		}
		defer item.entry.maintenance.Add(-1)
		entries = append(entries, item)
		locks = append(locks, item.entry)
	}
	slices.SortFunc(locks, func(a, b *indexEntry) int { return strings.Compare(a.name, b.name) })
	for _, entry := range locks {
		entry.useMu.RLock()
	}
	release := sync.OnceFunc(func() {
		for _, entry := range locks {
			entry.useMu.RUnlock()
		}
	})
	defer release()
	sources := make([]index.MergeSource, len(entries))
	for i := range entries {
		if err := n.bindSource(&entries[i], entries[:i]); err != nil {
			return MergedResult{}, err
		}
		sources[i] = entries[i].source
	}
	result, err := index.Merge(ctx, sources, merge, n.rerank.maxWindow, n.rerankScorer, release)
	if err != nil {
		return MergedResult{}, err
	}
	release()
	if n.plugins.hasHook(hookAfterSearch) {
		for _, s := range sources {
			if err := ctx.Err(); err != nil {
				return MergedResult{}, err
			}
			local := QueryResult{Hits: observedHits(result.Hits, s.Search.Index), AnalysisStale: s.Stale}
			local.Count = len(local.Hits)
			for _, group := range result.Groups {
				if hits := observedHits(group.Hits, s.Search.Index); len(hits) > 0 {
					local.Groups = append(local.Groups, model.GroupResult{Hits: hits, Values: group.Values})
				}
			}
			n.afterSearch(ctx, s.Search.Index, s.Params, local)
		}
	}
	return result, nil
}
