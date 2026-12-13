package index

import (
	"github.com/assetcorp/narsil/packages/go/engine/internal/index/projection"
	"github.com/assetcorp/narsil/packages/go/engine/internal/index/query"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
)

func (m *mergedSearch) fetch(hit candidate) (model.IndexedHit, error) {
	if err := m.reserve(1, 128); err != nil {
		return model.IndexedHit{}, err
	}
	s := hit.source
	components := hit.Components
	if components == nil && s.Params.IncludeScoreComponents && !hit.pinned {
		components = emptyComponents()
	}
	result := resultHit{ID: hit.ID, Score: model.Some(hit.Score), Components: components}
	drop := len(m.options.Sort) > 0 && !m.options.IncludeScores
	shown := s.Index.projectedHits([]resultHit{result}, s.q, s.documents, drop)
	if err := s.documents.failure(); err != nil {
		return model.IndexedHit{}, err
	}
	if err := s.Index.applyHighlights(shown, s.documents, s.q, s.pass); err != nil {
		return model.IndexedHit{}, err
	}
	if s.Attach != nil {
		if err := s.Attach(s.q.context(), &shown[0]); err != nil {
			return model.IndexedHit{}, err
		}
	}
	indexed := model.IndexedHit{Index: s.Search.Index, Hit: shown[0]}
	if m.options.Rerank != nil {
		if !model.MultiFits(indexed, &m.memory) {
			return model.IndexedHit{}, multiMemoryExceeded()
		}
	} else if err := model.CheckMultiResponse(indexed, &m.response); err != nil {
		return model.IndexedHit{}, err
	}
	return indexed, nil
}

func (m *mergedSearch) group(ranked []candidate, config model.GroupConfig) error {
	m.result.Groups = []model.IndexedGroup{}
	if len(ranked) == 0 {
		return nil
	}
	if err := m.reserve(len(ranked)*len(config.Fields), len(ranked)*(64+len(config.Fields)*96)); err != nil {
		return err
	}
	grouped := make([]query.GroupedHit, len(ranked))
	for _, s := range m.targets {
		var positions []int
		var local []resultHit
		for i, hit := range ranked {
			if hit.source == s {
				positions = append(positions, i)
				local = append(local, resultHit{ID: hit.ID, Score: model.Some(hit.Score)})
			}
		}
		if len(local) == 0 {
			continue
		}
		refs, err := s.Index.groupedHitsOf(s.q, local, s.q.params.Group.Fields)
		if err != nil {
			return err
		}
		for i, at := range positions {
			grouped[at] = query.GroupedHit{Score: -float64(at), Fields: refs[i].Fields}
		}
	}
	groups, err := query.GroupHits(grouped, config)
	if err != nil {
		return err
	}
	for _, group := range groups {
		head := ranked[group.Head]
		s := head.source
		fields := s.q.params.Group.Fields
		local := groupValuesOf(s.documents.withFields(head.ID, fields), fields)
		if err := s.documents.failure(); err != nil {
			return err
		}
		result := model.IndexedGroup{Values: map[string]any{}, Hits: make([]model.IndexedHit, len(group.Hits))}
		for field, value := range local {
			result.Values[s.common(field)] = value
		}
		for i, at := range group.Hits {
			if result.Hits[i], err = m.fetch(ranked[at]); err != nil {
				return err
			}
		}
		if config.Reduce != nil {
			rows := make([]reducerRow, len(group.Every))
			for i, at := range group.Every {
				hit := ranked[at]
				docs := hit.source.documents
				stored := docs.shownAs(hit.ID, projection.Whole())
				if err := docs.failure(); err != nil {
					return err
				}
				if !model.MultiFits(stored, &m.memory) {
					return multiMemoryExceeded()
				}
				rows[i] = reducerRow{document: stored, found: stored != nil, score: hit.Score}
			}
			m.reducers = append(m.reducers, rows)
		}
		m.result.Groups = append(m.result.Groups, result)
	}
	return nil
}
