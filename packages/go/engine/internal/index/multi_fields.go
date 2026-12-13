package index

import (
	"reflect"
	"slices"
	"strings"

	"github.com/assetcorp/narsil/packages/go/engine/internal/index/query"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/schema"
	"github.com/assetcorp/narsil/packages/go/engine/internal/text"
)

func (s *mergeTarget) common(path string) string {
	if name, ok := s.reverse[path]; ok {
		return name
	}
	return path
}

func (s *mergeTarget) local(path string) string {
	if name, ok := s.Search.FieldMap[path]; ok {
		return name
	}
	return path
}

func (s *mergeTarget) localList(paths []string) []string {
	local := make([]string, len(paths))
	for i, p := range paths {
		local[i] = s.local(p)
	}
	return local
}

func (s *mergeTarget) translate(opts model.MergeOptions, types map[string]string) error {
	s.reverse = map[string]string{}
	for common, local := range s.Search.FieldMap {
		if common == "" || local == "" || s.reverse[local] != "" {
			return badField(local)
		}
		s.reverse[local] = common
	}
	for _, field := range s.Index.settings.Schema.Fields() {
		if s.local(s.common(field.Path)) != field.Path {
			return badField(field.Path)
		}
	}
	paths := sortFieldNames(opts.Sort)
	s.Params.Sort = slices.Clone(opts.Sort)
	for i, path := range paths {
		s.Params.Sort[i].Field = s.local(path)
	}
	if opts.Group != nil {
		group := *opts.Group
		paths = append(paths, group.Fields...)
		group.Fields = s.localList(group.Fields)
		s.Params.Group = &group
	}
	if opts.Facets != nil {
		s.Params.Facets = model.FacetConfig{}
		for path, config := range opts.Facets {
			paths = append(paths, path)
			config.Limit = model.Optional[int]{}
			s.Params.Facets[s.local(path)] = config
		}
	}
	if opts.Rerank != nil {
		paths = append(paths, opts.Rerank.Fields...)
	}
	for _, common := range paths {
		local := s.local(common)
		if s.common(local) != common {
			return badField(common)
		}
		if field, ok := s.Index.settings.Schema.Field(local); ok {
			if kind, seen := types[common]; seen && kind != string(field.Base) {
				return badField(common)
			}
			types[common] = string(field.Base)
		}
	}
	s.Params.IncludeScores = opts.IncludeScores
	return nil
}

func (s *mergeTarget) prepare(m *mergedSearch, fields map[string]string, maxWindow int) error {
	opts := m.options
	if err := s.translate(opts, fields); err != nil {
		return err
	}
	var err error
	s.q, err = s.Index.prepareQuery(s.Params, QueryOptions{PhraseReady: s.PhraseReady})
	if err != nil {
		return err
	}
	q := s.q
	if (q.vectorOnly || q.hybrid || s.Params.Vector != nil) && (s.Params.Vector == nil || s.Params.Vector.Value == nil) {
		return incompatible("A vector ranking needs a query vector")
	}
	if opts.Rerank != nil {
		local := s.Search.Query
		rerank := *opts.Rerank
		rerank.Fields = s.localList(rerank.Fields)
		local.Rerank = &rerank
		s.rerank, err = s.Index.resolveRerankPlan(&local, maxWindow, m.depth)
		if err != nil {
			return err
		}
	}
	s.pass, err = s.Index.settings.Analyzer.Prepare()
	if err != nil {
		return err
	}
	q.ctx = m.ctx
	if err := s.Index.analyseQueryTerm(q, s.pass); err != nil {
		return err
	}
	if q.vectorOnly {
		return nil
	}
	if opts.Ranking == model.Score {
		if q.params.Scoring != "" && q.params.Scoring != model.ScoringDFS {
			return incompatible("Shared keyword scores require DFS")
		}
		q.params.Scoring = model.ScoringDFS
	}
	s.Search.Query.Scoring = s.Index.scoringModeOf(&q.params)
	s.plan, err = s.Index.planSearch(q, s.pass, q.term)
	return err
}

type fieldFactors struct {
	query.FieldBM25
	boost   float64
	partial bool
}

func (s *mergeTarget) keywordSettings(types map[string]schema.BaseFieldType) ([]any, error) {
	q, p := s.q.params, s.plan
	fields := map[string]fieldFactors{}
	for _, f := range s.Index.settings.Schema.Fields() {
		if !f.IsWordIndexed() || q.Fields != nil && !slices.Contains(q.Fields, f.Path) {
			continue
		}
		path := s.common(f.Path)
		if kind, ok := types[path]; ok && kind != f.Base {
			return nil, badField(path)
		}
		types[path] = f.Base
		factors := fieldFactors{query.FieldBM25{K1: query.DefaultBM25K1, B: query.DefaultBM25B}, 1, slices.Contains(p.partialFields, f.Path)}
		if boost, ok := q.Boost[f.Path]; ok {
			factors.boost = boost
		}
		if p.bm25 != nil {
			factors.K1, factors.B = p.bm25.K1, p.bm25.B
			if pair, ok := p.bm25.PerField[f.Path]; ok {
				factors.FieldBM25 = pair
			}
		}
		fields[path] = factors
	}
	match := q.TermMatch
	if match.Kind() == model.TermMatchAbsent {
		match = model.MatchAnyTerm()
	}
	return []any{s.Analysis, s.q.folds, s.q.foldLanguage, q.Term, q.Exact, p.tolerance, p.prefixLength, q.Prefix, q.PartialWords, match, fields}, nil
}

func metric(v *model.VectorQueryConfig) model.VectorMetric {
	if v.Metric == "" {
		return model.MetricCosine
	}
	return v.Metric
}

func (s *mergeTarget) sharesSpace(other *mergeTarget) bool {
	if s.HasSpace || other.HasSpace {
		return strings.TrimSpace(s.Space) != "" && s.Space == other.Space
	}
	return s.Adapter != 0 && s.Adapter == other.Adapter
}

func (m *mergedSearch) compatible() error {
	var signature []any
	var vector *mergeTarget
	types := map[string]schema.BaseFieldType{}
	for _, s := range m.targets {
		if s.rerank.query != m.targets[0].rerank.query {
			return rerankInvalid("Set rerank.query when the targets use different query texts", nil)
		}
		if m.options.Ranking != model.Score {
			continue
		}
		if s.plan != nil {
			settings, err := s.keywordSettings(types)
			if err != nil {
				return err
			}
			if signature != nil && !reflect.DeepEqual(settings, signature) {
				return incompatible("Keyword scores need compatible analysis, terms, fields and BM25 settings")
			}
			signature = settings
		}
		if s.q.hybrid || s.q.vectorOnly {
			if vector != nil {
				a, b := vector.Params.Vector, s.Params.Vector
				if !s.sharesSpace(vector) || metric(a) != metric(b) || !slices.Equal(a.Value, b.Value) {
					return incompatible("Vector scores need the same vector, metric and embedding space")
				}
			}
			vector = s
		}
	}
	return nil
}

func (m *mergedSearch) anchorFits() bool {
	s := m.targets[m.page.Source]
	for i, key := range m.page.SortKey {
		if key.IsMissing() {
			continue
		}
		field, ok := s.Index.settings.Schema.Field(s.q.params.Sort[i].Field)
		if !ok {
			return false
		}
		switch field.Base {
		case schema.BaseNumber, schema.BaseNumberList:
			if key.Kind != text.SortValueNumber {
				return false
			}
		case schema.BaseBoolean, schema.BaseBooleanList:
			if key.Kind != text.SortValueBoolean {
				return false
			}
		case schema.BaseEnum, schema.BaseEnumList:
			if key.Kind != text.SortValueString && key.Kind != text.SortValueNumber {
				return false
			}
		default:
			if key.Kind != text.SortValueString {
				return false
			}
		}
	}
	return true
}
