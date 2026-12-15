package engine

import (
	"context"
	"fmt"
	"reflect"

	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
)

type boundAdapter struct {
	adapter *safeEmbedder
	entry   *indexEntry
}

func (bound boundAdapter) fits(entry *indexEntry) bool {
	return entry.embedding != nil && bound.entry.embedding.dimensions == entry.embedding.dimensions &&
		sameEmbedder(bound.adapter, entry.embedding.adapter())
}

type queryEmbedding struct {
	boundAdapter
	params     model.QueryParams
	embeddings int
	superseded bool
}

func (embedded *queryEmbedding) fits(entry *indexEntry) bool {
	if embedded.adapter == nil {
		return true
	}
	return embedded.boundAdapter.fits(entry)
}

func sameEmbedder(used, current *safeEmbedder) bool {
	if used == nil || current == nil {
		return false
	}
	return used == current || (used.full == current.full && reflect.ValueOf(used.adapter).Comparable() &&
		used.adapter == current.adapter)
}

func (entry *indexEntry) queryEmbedderFor(params model.QueryParams) (*safeEmbedder, error) {
	vector := params.Vector
	if vector == nil {
		return nil, nil
	}
	text, hasText := vector.Text.Get()
	if !hasText {
		return nil, nil
	}
	if vector.Value != nil {
		return nil, narsilerr.New(narsilerr.CodeEmbeddingConfigInvalid, "Vector query cannot have both 'text' and 'value'", nil)
	}
	adapter := entry.embedding.adapter()
	if adapter == nil {
		if entry.embeddingName != "" {
			return nil, narsilerr.New(narsilerr.CodeEmbeddingConfigInvalid,
				fmt.Sprintf("Vector query with 'text' needs embedding adapter %q, which is not registered on this engine. Register it with RegisterEmbeddingAdapter or supply a raw vector.", entry.embeddingName),
				map[string]any{"adapter": entry.embeddingName})
		}
		return nil, narsilerr.New(narsilerr.CodeEmbeddingConfigInvalid,
			"Vector query with 'text' requires an embedding adapter on the index or instance", nil)
	}
	if text == "" {
		return nil, narsilerr.New(narsilerr.CodeDocValidationFailed, "Vector query 'text' must not be empty", nil)
	}
	return adapter, nil
}

func embedQueryText(ctx context.Context, adapter *safeEmbedder, vector *model.VectorQueryConfig) ([]float32, error) {
	text, _ := vector.Text.Get()
	field := vector.Field
	admission, _ := ctx.Value(multiAdmissionKey{}).(*multiAdmission)
	if admission == nil {
		return adapter.queryVector(ctx, text, field)
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if !admission.hold() {
		return nil, narsilerr.New(CodeTooManyRequests, "The multi-search has too many unfinished adapter calls", nil)
	}
	type answer struct {
		vector []float32
		err    error
	}
	ready := make(chan answer, 1)
	go func() {
		defer admission.release()
		raw, err := adapter.queryVector(ctx, text, field)
		ready <- answer{vector: raw, err: err}
	}()
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case result := <-ready:
		return result.vector, result.err
	}
}

func (s *safeEmbedder) queryVector(ctx context.Context, text, field string) ([]float32, error) {
	raw, err := s.Embed(ctx, text, model.EmbeddingForQuery)
	if err != nil {
		if _, isEngineError := narsilerr.As(err); isEngineError {
			return nil, err
		}
		return nil, narsilerr.New(narsilerr.CodeEmbeddingFailed,
			"The embedding adapter cannot embed the query: "+err.Error(), map[string]any{"cause": err.Error()})
	}
	return raw, validateEmbedded(raw, field, s.full)
}

func resolveQueryVector(params model.QueryParams, raw []float32, dimensions int) (model.QueryParams, error) {
	value, err := embeddingVector(raw, dimensions, params.Vector.Field)
	if err != nil {
		return params, err
	}
	resolved := *params.Vector
	resolved.Value = value
	resolved.Text = model.Optional[string]{}
	params.Vector = &resolved
	return params, nil
}

func queryAdapterKeptChanging(indexName string, embeddings int) error {
	return narsilerr.New(narsilerr.CodeWorkerBusy,
		fmt.Sprintf("The embedding adapter of index %q changed after each of %d query embeddings", indexName, embeddings),
		map[string]any{"indexName": indexName, "embeddings": embeddings})
}

func (n *Narsil) embedForQuery(ctx context.Context, indexName string, entry *indexEntry, release func(),
	params model.QueryParams, earlier *queryEmbedding) (*indexEntry, func(), queryEmbedding, error) {
	for {
		embeddings := 0
		if earlier != nil {
			if !earlier.superseded && earlier.fits(entry) {
				return entry, release, *earlier, nil
			}
			embeddings = earlier.embeddings
		}
		if embeddings >= maxCallsAcrossIndexChanges {
			release()
			return nil, nil, queryEmbedding{}, queryAdapterKeptChanging(indexName, embeddings)
		}
		adapter, err := entry.queryEmbedderFor(params)
		if err != nil {
			release()
			return nil, nil, queryEmbedding{}, err
		}
		if adapter == nil {
			return entry, release, queryEmbedding{params: params}, nil
		}
		release()
		raw, err := embedQueryText(ctx, adapter, params.Vector)
		if err != nil {
			return nil, nil, queryEmbedding{}, err
		}
		embedded := queryEmbedding{boundAdapter: boundAdapter{adapter: adapter, entry: entry}, embeddings: embeddings + 1}
		if entry, release, err = n.acquire(indexName); err != nil {
			return nil, nil, queryEmbedding{}, err
		}
		if sameEmbedder(adapter, entry.embedding.adapter()) {
			embedded.entry = entry
			embedded.params, err = resolveQueryVector(params, raw, entry.embedding.dimensions)
			if err != nil {
				release()
				return nil, nil, queryEmbedding{}, err
			}
			return entry, release, embedded, nil
		}
		embedded.superseded = true
		earlier = &embedded
	}
}
