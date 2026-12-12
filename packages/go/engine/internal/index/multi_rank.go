package index

import (
	"math"

	"github.com/assetcorp/narsil/packages/go/engine/internal/core"

	"github.com/assetcorp/narsil/packages/go/engine/internal/index/query"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
)

func (s *mergeTarget) vectorLimit(m *mergedSearch) int {
	if !m.hybrid && (len(m.options.Sort) > 0 || m.options.Group != nil || m.options.Facets != nil || len(m.options.Pinned) > 0) {
		return max(1, s.count)
	}
	return max(1, min(s.count, m.needed))
}

func (m *mergedSearch) keywordHits(s *mergeTarget) ([]candidate, []uint64, error) {
	mode := s.Index.scoringModeOf(s.plan.query)
	if s.plan.stats == nil && (mode == model.ScoringDFS || mode == model.ScoringBroadcast) && !isBlank(s.plan.query.Term) {
		stats, err := s.Index.collectQueryTermStats(s.views, s.plan)
		if err != nil {
			return nil, nil, err
		}
		s.plan.stats = stats
	}
	lists := make([][]scoredHit, len(s.views))
	totals := make([]uint64, len(s.views))
	for i, view := range s.views {
		if err := m.ctx.Err(); err != nil {
			return nil, nil, err
		}
		plan := *s.plan
		snapshot := s.q.reads.reading.Snapshots[i]
		if plan.needsAll {
			plan.needsAll = false
			plan.maxResults = min(m.remaining, snapshot.Count())
		}
		bytes := 240 + 64*len(m.options.Sort)
		if plan.query.IncludeScoreComponents {
			bytes += 128 * (len(view.FieldNames) + len(plan.term.unique))
		}
		if min(snapshot.Count(), plan.maxResults) > m.memory/bytes {
			return nil, nil, multiMemoryExceeded()
		}
		outcome, err := s.Index.searchPartition(snapshot, view, &plan)
		if err != nil {
			return nil, nil, err
		}
		if s.plan.needsAll && outcome.totalMatched > len(outcome.scored) {
			return nil, nil, MultiWorkExceeded()
		}
		if err := m.reserve(len(outcome.scored), bytes*len(outcome.scored)); err != nil {
			return nil, nil, err
		}
		if err := m.collectFacets(s, view, outcome.matched); err != nil {
			return nil, nil, err
		}
		lists[i], totals[i] = outcome.scored, uint64(outcome.totalMatched)
	}
	scored, err := mergeScored(lists)
	if err != nil {
		return nil, nil, err
	}
	hits, err := m.candidates(s, scored)
	return hits, totals, err
}

func (m *mergedSearch) vectorFacets(s *mergeTarget, hits []VectorHit) error {
	matched := make([][][]uint32, len(s.views))
	for i, view := range s.views {
		matched[i] = query.MatchedSets(view)
	}
	for _, hit := range hits {
		i := s.Index.partitionOf(hit.ID)
		segment, ordinal, ok, err := s.q.reads.reading.Snapshots[i].Locate(hit.ID)
		if err != nil {
			return err
		}
		if ok {
			query.MarkMatched(matched[i], segment, ordinal)
		}
	}
	for i, view := range s.views {
		if err := m.collectFacets(s, view, matched[i]); err != nil {
			return err
		}
	}
	return nil
}

func (m *mergedSearch) vectorHits(s *mergeTarget) ([]candidate, VectorOutcome, error) {
	config := *s.Params.Vector
	if floor, set := s.Params.MinScore.Get(); set {
		config.Similarity = model.Some(max(floor, config.Similarity.Or(math.Inf(-1))))
	}
	found := VectorOutcome{MatchedExact: true}
	if !s.accepted.matchesNothing() {
		window := 0
		if m.depth.IsSet() {
			window = hybridRescoreWindow
		}
		var err error
		found, err = s.Index.searchVectorLeg(s.q.context(), &config, s.vectorLimit(m), window, s.accepted)
		if err != nil {
			return nil, found, err
		}
	}
	if !m.hybrid && m.options.Facets != nil {
		if err := m.vectorFacets(s, found.Hits); err != nil {
			return nil, found, err
		}
	}
	hits, err := m.candidates(s, scoredOfVectorHits(found.Hits))
	return hits, found, err
}

func (m *mergedSearch) rankings() ([]candidate, []candidate, error) {
	var words, vectors []candidate
	var totals []uint64
	m.result.CountExact = true
	for _, s := range m.targets {
		if err := m.ctx.Err(); err != nil {
			return nil, nil, err
		}
		vector := s.q.vectorOnly || s.q.hybrid
		if s.q.filters != nil && (vector || s.RestrictPins && len(m.options.Pinned) > 0) {
			if err := m.reserve(0, s.count*32); err != nil {
				return nil, nil, err
			}
			accepted, err := s.Index.acceptedForVectors(s.q)
			if err != nil {
				return nil, nil, err
			}
			s.accepted = accepted
		}
		if s.plan != nil {
			hits, counts, err := m.keywordHits(s)
			if err != nil {
				return nil, nil, err
			}
			totals = append(totals, counts...)
			words = append(words, hits...)
		}
		if vector {
			hits, found, err := m.vectorHits(s)
			if err != nil {
				return nil, nil, err
			}
			totals = append(totals, uint64(found.Matched))
			m.result.CountExact = m.result.CountExact && found.MatchedExact
			vectors = append(vectors, hits...)
		}
	}
	var err error
	if m.result.Count, err = sumParts(totals); err != nil {
		return nil, nil, err
	}
	if words, err = m.order(words); err != nil {
		return nil, nil, err
	}
	if vectors, err = m.order(vectors); err != nil {
		return nil, nil, err
	}
	return words, vectors, nil
}

func (m *mergedSearch) execute(release func(), scorer RerankScorer) error {
	words, vectors, err := m.rankings()
	if err != nil {
		return err
	}
	m.counts = core.MergeCounts{Total: uint64(m.result.Count), Exact: m.result.CountExact, Hybrid: m.hybrid}
	ranked := words
	if m.vector && !m.hybrid {
		ranked = vectors
	}
	if err := m.mergeFacets(); err != nil {
		return err
	}
	if m.options.Group != nil {
		if err := m.group(ranked, *m.options.Group); err != nil {
			return err
		}
	}
	if m.hybrid {
		if ranked, err = m.fuse(words, vectors); err != nil {
			return err
		}
	}
	if err := m.loadPins(); err != nil {
		return err
	}
	page, err := m.selectPage(ranked, true)
	if err != nil {
		return err
	}
	if m.options.Rerank != nil {
		if err := m.rerankPage(ranked, page, release, scorer); err != nil {
			return err
		}
	} else {
		m.result.Hits = make([]model.IndexedHit, len(page))
		for i, hit := range page {
			if m.result.Hits[i], err = m.fetch(hit); err != nil {
				return err
			}
		}
	}
	release()
	for i, rows := range m.reducers {
		if err := m.ctx.Err(); err != nil {
			return err
		}
		reduced, failure := foldGroupReducer(*m.options.Group.Reduce, rows)
		if failure.IsSet() {
			m.result.Groups[i].ReducerError = failure.Or("")
		} else {
			m.result.Groups[i].Reduced = model.Some(reduced)
		}
		if err := model.CheckMultiResponse(m.result.Groups[i].Reduced, &m.response); err != nil {
			return err
		}
	}
	return m.ctx.Err()
}
