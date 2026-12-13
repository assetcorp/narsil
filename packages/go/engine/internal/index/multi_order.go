package index

import (
	"github.com/assetcorp/narsil/packages/go/engine/internal/core"
	"github.com/assetcorp/narsil/packages/go/engine/internal/index/query"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
	"github.com/assetcorp/narsil/packages/go/engine/internal/text"
)

func (m *mergedSearch) ranks(count int, pair func(int) (string, string)) ([]uint32, error) {
	ranks, _, err := m.identityOrder(count, pair, false)
	return ranks, err
}

func (m *mergedSearch) identityOrder(count int, pair func(int) (string, string), countOnly bool) ([]uint32, uint64, error) {
	size := 0
	for i := range count {
		a, b := pair(i)
		size += len(a) + len(b)
	}
	if err := m.reserve(0, 2*size+count*12); err != nil {
		return nil, 0, err
	}
	offsets := make([]uint32, 2*count+1)
	units := make([]uint16, 0, size)
	for i := range count {
		a, b := pair(i)
		units = text.AppendUTF16(units, a)
		offsets[i*2+1] = uint32(len(units))
		units = text.AppendUTF16(units, b)
		offsets[i*2+2] = uint32(len(units))
	}
	return m.workspace.Identities(units, offsets, countOnly)
}

func (m *mergedSearch) identities(hits []candidate) ([]uint32, error) {
	return m.ranks(len(hits), func(i int) (string, string) { return hits[i].ID, hits[i].source.Search.Index })
}

func (m *mergedSearch) fieldOrder(hits []candidate, ranks []uint32) ([]uint32, error) {
	fields := m.options.Sort
	n := len(hits)
	bits := make([]uint32, (n+31)/32)
	for i := range n {
		bits[i/32] |= 1 << (i % 32)
	}
	req := core.SortSelectRequest{Columns: make([]core.SortColumn, len(fields)+1), Directions: make([]uint8, len(fields)+1),
		Live: bits, Filter: bits, Output: make([]uint32, n), Limit: uint32(n)}
	values := make([]text.SortValue, n)
	for col := range req.Columns {
		if col < len(fields) && fields[col].Direction == model.SortDescending {
			req.Directions[col] = core.SortDescending
		}
		units := 0
		for i, hit := range hits {
			if col == len(fields) {
				values[i] = text.NumberSortValue(float64(ranks[i]))
			} else {
				values[i] = hit.key[col]
				units += len(values[i].Text)
			}
		}
		if err := m.reserve(0, 2*units+n*20); err != nil {
			return nil, err
		}
		req.Columns[col] = core.SortColumn{Dirty: bits, Current: query.SortValues(values)}
	}
	count, err := m.workspace.SortSelect(&req)
	if err != nil {
		return nil, err
	}
	return req.Output[:count], nil
}

func orderedCandidates(hits []candidate, output core.FusionOutput) []candidate {
	ordered := make([]candidate, len(output.Keys))
	for i, pos := range output.Keys {
		ordered[i] = hits[pos]
		ordered[i].Score = output.Scores[i]
	}
	return ordered
}

func (m *mergedSearch) order(hits []candidate) ([]candidate, error) {
	n := len(hits)
	if n == 0 || n == 1 && m.options.Ranking != model.Rank {
		return hits, nil
	}
	ranks, err := m.identities(hits)
	if err != nil {
		return nil, err
	}
	if m.options.Ranking == model.Rank {
		var offsets []uint32
		var weights []float64
		for i, hit := range hits {
			if i == 0 || hits[i-1].source != hit.source {
				offsets = append(offsets, uint32(i))
				weights = append(weights, hit.source.Search.Weight.Or(1))
			}
		}
		out, err := m.workspace.WeightedOrder(append(offsets, uint32(n)), ranks, weights, uint32(m.options.K.Or(query.DefaultRankConstant)))
		if err != nil {
			return nil, err
		}
		return orderedCandidates(hits, out), nil
	}
	var positions []uint32
	if len(m.options.Sort) > 0 {
		positions, err = m.fieldOrder(hits, ranks)
	} else {
		req := core.RankingMergeRequest{Offsets: make([]uint32, n+1), Scores: make([]float64, n), IDRanks: ranks, Limit: uint32(n)}
		for i := range hits {
			req.Offsets[i] = uint32(i)
			req.Scores[i] = hits[i].Score
		}
		req.Offsets[n] = uint32(n)
		out := core.MergeOutput{Lists: make([]uint32, n), Indices: make([]uint32, n)}
		var count uint32
		count, err = m.workspace.MergeRankings(&req, &out)
		positions = out.Lists[:count]
	}
	if err != nil {
		return nil, err
	}
	if len(positions) != n {
		return nil, narsilerr.New(narsilerr.CodePartitionCorrupted, "The merged ranking lost a hit", nil)
	}
	ordered := make([]candidate, n)
	for i, pos := range positions {
		ordered[i] = hits[pos]
	}
	return ordered, nil
}

func (m *mergedSearch) candidates(s *mergeTarget, scored []scoredHit) ([]candidate, error) {
	var keys map[string][]text.SortValue
	if len(m.options.Sort) > 0 {
		var err error
		_, keys, err = s.Index.hitsInSortOrder(s.q, hitsOf(scored, len(scored), false))
		if err != nil {
			return nil, err
		}
	}
	hits := make([]candidate, len(scored))
	for i, hit := range scored {
		hits[i] = candidate{source: s, scoredHit: hit, key: keys[hit.ID]}
	}
	return hits, nil
}

func (m *mergedSearch) fuse(words, vectors []candidate) ([]candidate, error) {
	words = words[:min(m.needed, len(words))]
	vectors = vectors[:min(m.needed, len(vectors))]
	all := append(words[:len(words):len(words)], vectors...)
	keys, err := m.identities(all)
	if err != nil {
		return nil, err
	}
	byKey := make([]candidate, len(all))
	scores := make([]float64, len(all))
	wordCount, vectorCount := min(len(words), m.countDepth), min(len(vectors), m.countDepth)
	for i := len(all) - 1; i >= 0; i-- {
		byKey[keys[i]] = all[i]
		scores[i] = all[i].Score
	}
	m.counts.Text = uint64(wordCount)
	m.counts.Vectors = uint64(vectorCount)
	if len(all) == 0 {
		m.result.Count, m.result.CountExact, err = core.MergedCount(m.counts)
		return nil, totalFailure(err)
	}
	req := core.FusionRequest{Strategy: core.FusionReciprocalRank, RankConstant: m.fusion.K, Alpha: m.fusion.Alpha,
		Text:    core.FusionLeg{Keys: keys[:len(words)], Scores: scores[:len(words)]},
		Vector:  core.FusionLeg{Keys: keys[len(words):], Scores: scores[len(words):]},
		IDRanks: make([]uint32, len(all))}
	for i := range req.IDRanks {
		req.IDRanks[i] = uint32(i)
	}
	if m.fusion.Strategy == query.FusionLinear {
		req.Strategy = core.FusionLinear
	}
	out := core.FusionOutput{Keys: make([]uint32, len(all)), Scores: make([]float64, len(all))}
	n, err := m.workspace.Fuse(&req, &out)
	if err != nil {
		return nil, err
	}
	m.counts.Distinct = uint64(n)
	if wordCount+vectorCount != len(all) {
		_, total, err := m.identityOrder(wordCount+vectorCount, func(i int) (string, string) {
			if i < wordCount {
				return words[i].ID, words[i].source.Search.Index
			}
			hit := vectors[i-wordCount]
			return hit.ID, hit.source.Search.Index
		}, true)
		if err != nil {
			return nil, totalFailure(err)
		}
		m.counts.Distinct = total
	}
	m.result.Count, m.result.CountExact, err = core.MergedCount(m.counts)
	if err != nil {
		return nil, totalFailure(err)
	}
	keep := min(int(n), m.depth.Or(int(n)))
	fused := make([]candidate, keep)
	if keep < int(n) && len(m.options.Pinned) != 0 && m.result.CountExact {
		fused = make([]candidate, n)
		m.uncut = fused
	}
	for i := range fused {
		fused[i] = byKey[out.Keys[i]]
		fused[i].Score = out.Scores[i]
	}
	return fused[:keep], nil
}
