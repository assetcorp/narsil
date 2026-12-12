package index

import (
	"github.com/assetcorp/narsil/packages/go/engine/internal/core"
	"github.com/assetcorp/narsil/packages/go/engine/internal/index/cursor"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
)

func (hit candidate) identity() string { return hit.source.Search.Index + "\x00" + hit.ID }

func (m *mergedSearch) loadPins() error {
	if len(m.options.Pinned) == 0 {
		return nil
	}
	sources := map[string]*mergeTarget{}
	access := map[string]pinAccess{}
	for _, s := range m.targets {
		sources[s.Search.Index] = s
		if s.RestrictPins && s.q.filters != nil {
			access[s.Search.Index] = pinAccess{}
		}
	}
	seen := map[string]bool{}
	for _, pin := range m.options.Pinned {
		if err := m.ctx.Err(); err != nil {
			return err
		}
		s := sources[pin.Index]
		hit := candidate{source: s, scoredHit: scoredHit{ID: pin.DocID}, pinned: true}
		key := hit.identity()
		if seen[key] {
			continue
		}
		seen[key] = true
		if check := access[pin.Index]; check != nil {
			ok, err := check.permits(s.Index, s.q, pin.DocID)
			if err != nil {
				return err
			}
			if !ok {
				continue
			}
		}
		if !s.documents.has(pin.DocID) {
			if err := s.documents.failure(); err != nil {
				return err
			}
			continue
		}
		m.pins = append(m.pins, uint64(pin.Position))
		m.pinned = append(m.pinned, hit)
	}
	return nil
}

func (m *mergedSearch) pinOrder(hits []candidate) ([]int32, uint64, error) {
	ranks, err := m.ranks(len(hits)+len(m.pinned), func(i int) (string, string) {
		if i < len(hits) {
			return hits[i].ID, hits[i].source.Search.Index
		}
		hit := m.pinned[i-len(hits)]
		return hit.ID, hit.source.Search.Index
	})
	if err != nil {
		return nil, 0, err
	}
	return m.workspace.PlaceMergedPins(ranks, m.pins, uint32(m.depth.Or(0)))
}

func (m *mergedSearch) place(hits []candidate, count bool) ([]candidate, error) {
	if len(m.pins) == 0 {
		return hits, nil
	}
	order, extra, err := m.pinOrder(hits)
	if err != nil {
		return nil, err
	}
	if count && extra > 0 && m.result.CountExact {
		if m.uncut != nil {
			_, extra, err = m.pinOrder(m.uncut)
			if err != nil {
				return nil, err
			}
		}
		m.counts.Ranked = uint64(len(hits))
		m.counts.Extra = extra
		m.result.Count, m.result.CountExact, err = core.MergedCount(m.counts)
		if err != nil {
			return nil, totalFailure(err)
		}
	}
	placed := make([]candidate, min(len(order), m.depth.Or(len(order))))
	for i, entry := range order[:len(placed)] {
		if entry < 0 {
			placed[i] = m.pinned[-1-entry]
		} else {
			placed[i] = hits[entry]
		}
	}
	return placed, nil
}

func (m *mergedSearch) seek(hits []candidate) (int, error) {
	if m.positional || m.page.Anchor == "" {
		return 0, nil
	}
	rows := make([]candidate, 0, len(hits)+1)
	for _, hit := range hits {
		if !hit.pinned {
			rows = append(rows, hit)
		}
	}
	marker := *m.targets[m.page.Source]
	anchor := candidate{source: &marker, key: m.page.SortKey, scoredHit: scoredHit{ID: m.page.Anchor, Score: m.page.Score.Or(0)}}
	sorted, err := m.order(append(rows, anchor))
	if err != nil {
		return 0, err
	}
	for i, hit := range sorted {
		if hit.source == &marker {
			return i, nil
		}
	}
	return 0, badCursor()
}

func (m *mergedSearch) selectPage(ranked []candidate, first bool) ([]candidate, error) {
	hits, err := m.place(ranked, first)
	if err != nil {
		return nil, err
	}
	skip, err := m.seek(hits)
	if err != nil {
		return nil, err
	}
	eligible := make([]byte, len(hits))
	for i, hit := range hits {
		if hit.pinned {
			eligible[i] = 2
		} else {
			eligible[i] = 1
		}
	}
	positions, anchor, depth, err := core.ResumeMergedPage(core.MergedPage{
		Entries: eligible, Offset: uint32(m.offset), Limit: uint32(m.limit), Skip: uint32(skip),
		Window: cursor.ResultWindow, Depth: uint64(m.page.Depth), Positional: m.positional,
	})
	if err != nil {
		return nil, totalFailure(err)
	}
	selected := make([]candidate, len(positions))
	for i, pos := range positions {
		selected[i] = hits[pos]
	}
	if first && m.options.Rerank != nil {
		return selected, nil
	}
	next := m.page
	next.Depth = int(depth)
	canPage := !m.hybrid || m.depth.IsSet() || m.options.Rerank != nil
	if depth != 0 && canPage {
		if anchor >= 0 {
			hit := hits[anchor]
			next.Anchor, next.Source, next.SortKey, next.Score = hit.ID, hit.source.position, hit.key, model.Some(hit.Score)
		}
		m.result.Cursor, err = cursor.EncodeMerged(next)
	}
	return selected, err
}

func (m *mergedSearch) rerankPage(ranked, page []candidate, release func(), scorer RerankScorer) error {
	plan := m.targets[0].rerank
	if len(page) == 0 {
		release()
		if err := m.ctx.Err(); err != nil {
			return err
		}
		m.result.Hits = []model.IndexedHit{}
		_, err := scorer(m.ctx, plan.adapter, plan.query, nil)
		return err
	}
	count := min(plan.window, len(ranked))
	texts := make([]string, count)
	fetched := map[string]model.IndexedHit{}
	for _, list := range [][]candidate{ranked[:count], page} {
		for _, hit := range list {
			key := hit.identity()
			if _, ok := fetched[key]; ok && !hit.pinned {
				continue
			}
			shown, err := m.fetch(hit)
			if err != nil {
				return err
			}
			fetched[key] = shown
		}
	}
	for i, hit := range ranked[:count] {
		s := hit.source
		texts[i] = rerankTexts(s.documents, []model.Hit{{ID: hit.ID}}, s.rerank.fields)[0]
		if err := s.documents.failure(); err != nil {
			return err
		}
		if err := m.reserve(0, len(texts[i])); err != nil {
			return err
		}
	}
	release()
	if err := m.ctx.Err(); err != nil {
		return err
	}
	scores, err := scorer(m.ctx, plan.adapter, plan.query, texts)
	if err != nil {
		return err
	}
	if err := m.ctx.Err(); err != nil {
		return err
	}
	ranks, err := m.identities(ranked[:count])
	if err != nil {
		return err
	}
	original := make([]float64, len(ranked))
	for i := range ranked {
		original[i] = ranked[i].Score
	}
	out, err := m.workspace.Rerank(original, scores, ranks)
	if err != nil {
		return err
	}
	selected, err := m.selectPage(orderedCandidates(ranked, out), false)
	if err != nil {
		return err
	}
	m.result.Hits = make([]model.IndexedHit, len(selected))
	for i, hit := range selected {
		shown, ok := fetched[hit.identity()]
		if !ok {
			return narsilerr.New(narsilerr.CodeMultiSearchNotReady, "The reranked page needs an unavailable document", nil)
		}
		shown.Score = model.Some(hit.Score)
		m.result.Hits[i] = shown
	}
	return nil
}
