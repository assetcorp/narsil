package query

import (
	"context"

	"github.com/assetcorp/narsil/packages/go/engine/internal/core"
)

func StatisticsRows(ctx context.Context, views []*View, tokens []string, columns map[string]int, rows []uint64, width int) error {
	workspace, err := core.AcquireWorkspace()
	if err != nil {
		return err
	}
	defer workspace.Release()
	s := &searcher{workspace: workspace}
	s.terms.reset()
	for _, token := range tokens {
		s.terms.add(token)
	}
	for _, view := range views {
		for i := range view.Segments {
			if err := ctx.Err(); err != nil {
				return err
			}
			segment := &view.Segments[i]
			row := rows[:width]
			rows = rows[width:]
			row[0] = uint64(segment.liveDocuments())
			for field, path := range view.FieldNames {
				if length, ok := segment.fieldTotal(field); ok {
					row[columns[path]] = uint64(length)
				}
			}
			for at, token := range tokens {
				frequency, err := s.segmentFrequency(segment, token)
				if err != nil {
					return err
				}
				row[1+at] = uint64(frequency)
			}
		}
	}
	return nil
}
