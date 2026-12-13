package index

import (
	"github.com/assetcorp/narsil/packages/go/engine/internal/index/query"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
)

type pinAccess map[int][][]uint32

func (access pinAccess) permits(ix *Index, q *preparedQuery, id string) (bool, error) {
	if q.filters == nil {
		return true, nil
	}
	at := ix.partitionOf(id)
	segment, ordinal, found, err := q.reads.reading.Snapshots[at].Locate(id)
	if err != nil || !found {
		return false, err
	}
	matched, ok := access[at]
	if !ok {
		views, err := q.reads.views.all()
		if err != nil {
			return false, err
		}
		matched, err = q.filters.evaluate(views[at])
		if err != nil {
			return false, err
		}
		access[at] = matched
	}
	return segment >= 0 && segment < len(matched) && int(ordinal>>5) < len(matched[segment]) &&
		matched[segment][ordinal>>5]&(1<<(ordinal&31)) != 0, nil
}

func (ix *Index) restrictPins(q *preparedQuery) error {
	access := pinAccess{}
	visible := make([]model.PinnedDocument, 0, len(q.params.Pinned))
	for _, pin := range q.params.Pinned {
		ok, err := access.permits(ix, q, pin.DocID)
		if err != nil {
			return err
		}
		if ok {
			visible = append(visible, pin)
		}
	}
	q.params.Pinned = visible
	return nil
}

func pinsOf(pinned []model.PinnedDocument) []query.Pin {
	pins := make([]query.Pin, len(pinned))
	for at, entry := range pinned {
		pins[at] = query.Pin{ID: entry.DocID, Position: entry.Position}
	}
	return query.DedupePinned(pins)
}

func storedPinsOf(pinned []model.PinnedDocument, has func(id string) bool) []query.Pin {
	deduped := pinsOf(pinned)
	kept := deduped[:0]
	for _, pin := range deduped {
		if has(pin.ID) {
			kept = append(kept, pin)
		}
	}
	return kept
}

func pinnedIDsOf(pins []query.Pin) map[string]struct{} {
	ids := make(map[string]struct{}, len(pins))
	for _, pin := range pins {
		ids[pin.ID] = struct{}{}
	}
	return ids
}

func placePinned(hits []resultHit, pins []query.Pin) ([]resultHit, int, error) {
	if len(pins) == 0 {
		return hits, 0, nil
	}
	ids := make([]string, len(hits))
	for at, hit := range hits {
		ids[at] = hit.ID
	}
	order, ranked, err := query.PinnedOrder(ids, pins, model.Optional[int]{})
	if err != nil {
		return nil, 0, err
	}
	placed := make([]resultHit, len(order))
	for at, entry := range order {
		if entry >= 0 {
			placed[at] = hits[entry]
			continue
		}
		placed[at] = resultHit{ID: pins[-1-entry].ID, Score: model.Some(0.0)}
	}
	fromOutside := 0
	for _, position := range ranked {
		if position < 0 {
			fromOutside++
		}
	}
	return placed, fromOutside, nil
}
