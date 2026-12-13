package index

import (
	"github.com/assetcorp/narsil/packages/go/engine/internal/core"
	"github.com/assetcorp/narsil/packages/go/engine/internal/index/query"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
)

func totalFailure(err error) error {
	if status, ok := err.(*core.StatusError); ok && status.Status == core.StatusNeedsRoom {
		return narsilerr.New(narsilerr.CodeSearchTotalOverflow, "A search total exceeds the exact integer range", nil)
	}
	return err
}

func sumParts(parts []uint64) (int, error) {
	var sum [1]uint64
	if err := core.SumStatistics(parts, sum[:]); err != nil {
		return 0, totalFailure(err)
	}
	return int(sum[0]), nil
}

func (m *mergedSearch) sharedStatistics() error {
	tokens, fields := &tokenSet{}, &tokenSet{}
	segments := 0
	for _, s := range m.targets {
		if s.plan == nil {
			continue
		}
		for _, token := range s.Index.statsTokensOf(s.plan).order {
			tokens.add(token)
		}
		if err := addReachedTokens(tokens, s.views, s.plan); err != nil {
			return err
		}
		if err := addFoldedTokens(tokens, s.views, s.plan); err != nil {
			return err
		}
		for _, view := range s.views {
			segments += len(view.Segments)
			for _, field := range view.FieldNames {
				fields.add(s.common(field))
			}
		}
	}
	width := 1 + len(tokens.order) + len(fields.order)
	if err := m.reserve(width*segments, 8*width*(segments+1)); err != nil {
		return err
	}
	rows := make([]uint64, width*segments)
	totals := make([]uint64, width)
	rest := rows
	for _, s := range m.targets {
		if s.plan == nil {
			continue
		}
		columns := map[string]int{}
		for at, field := range fields.order {
			if path := s.local(field); s.common(path) == field {
				columns[path] = at + 1 + len(tokens.order)
			}
		}
		if err := query.StatisticsRows(m.ctx, s.views, tokens.order, columns, rest, width); err != nil {
			return err
		}
		for _, view := range s.views {
			rest = rest[width*len(view.Segments):]
		}
	}
	if err := core.SumStatistics(rows, totals); err != nil {
		return totalFailure(err)
	}
	frequencies := make(map[string]float64, len(tokens.order))
	for at, token := range tokens.order {
		frequencies[token] = float64(totals[at+1])
	}
	global, err := core.FieldAverages(totals[0], totals[1+len(tokens.order):])
	if err != nil {
		return totalFailure(err)
	}
	for _, s := range m.targets {
		if s.plan == nil {
			continue
		}
		averages := map[string]float64{}
		for at, field := range fields.order {
			if path := s.local(field); s.common(path) == field {
				averages[path] = global[at]
			}
		}
		s.plan.stats = &query.Statistics{TotalDocuments: float64(totals[0]), DocumentFrequencies: frequencies, AverageLengths: averages, CommonFields: s.reverse}
	}
	return nil
}

func (m *mergedSearch) collectFacets(s *mergeTarget, view *query.View, matched [][]uint32) error {
	if s.q.params.Facets == nil {
		return nil
	}
	local, err := facetsOf(view, matched, s.q.params.Facets)
	if err != nil {
		return err
	}
	for path, result := range local {
		if err := m.reserve(len(result.Values), len(result.Values)*128); err != nil {
			return err
		}
		field := s.common(path)
		m.facets[field] = append(m.facets[field], result)
	}
	return nil
}

func (m *mergedSearch) mergeFacets() error {
	if m.options.Facets == nil {
		return nil
	}
	m.result.Facets = map[string]model.FacetResult{}
	for path, parts := range m.facets {
		options := m.options.Facets[path]
		byValue := map[string]uint32{}
		var labels []string
		var keys []uint32
		var counts []uint64
		for _, part := range parts {
			for _, bucket := range part.Values {
				key, ok := byValue[bucket.Value]
				if !ok {
					key = uint32(len(labels))
					byValue[bucket.Value] = key
					labels = append(labels, bucket.Value)
				}
				keys = append(keys, key)
				counts = append(counts, uint64(bucket.Count))
			}
		}
		for _, part := range parts {
			keys = append(keys, uint32(len(labels)))
			counts = append(counts, uint64(part.ErrorBound))
		}
		ranks, err := m.ranks(len(labels), func(i int) (string, string) { return labels[i], "" })
		if err != nil {
			return err
		}
		limit := options.Limit.Or(0)
		if limit <= 0 || limit > len(labels) {
			limit = len(labels)
		}
		order, totals, err := m.workspace.MergeWideFacets(keys, counts, ranks, options.Sort == model.SortAscending, limit)
		if err != nil {
			return totalFailure(err)
		}
		result := model.FacetResult{Count: limit, Values: make([]model.FacetCount, limit), ErrorBound: int(totals[len(labels)])}
		for at, key := range order {
			result.Values[at] = model.FacetCount{Value: labels[key], Count: int(totals[key])}
		}
		m.result.Facets[path] = result
	}
	return nil
}
