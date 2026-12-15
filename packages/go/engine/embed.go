package engine

import (
	"context"
	"fmt"
	"math"
	"strings"
	"sync"

	"github.com/assetcorp/narsil/packages/go/engine/internal/codec"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
)

type safeEmbedder struct {
	adapter model.EmbeddingAdapter
	full    int
	minimum int
}

func (s *safeEmbedder) Embed(ctx context.Context, input string, purpose model.EmbeddingPurpose) (vector []float32, err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			vector, err = nil, fmt.Errorf("the adapter panicked: %v", recovered)
		}
	}()
	return s.adapter.Embed(ctx, input, purpose)
}

func (s *safeEmbedder) embedBatch(ctx context.Context, inputs []string, purpose model.EmbeddingPurpose) (vectors [][]float32, failures []error, err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			vectors, err = nil, fmt.Errorf("the adapter panicked: %v", recovered)
		}
	}()
	if batch, batches := s.adapter.(model.BatchEmbeddingAdapter); batches {
		vectors, err = batch.EmbedBatch(ctx, inputs, purpose)
		return vectors, nil, err
	}
	vectors = make([][]float32, len(inputs))
	failures = make([]error, len(inputs))
	for start := 0; start < len(inputs); start += embeddingConcurrency {
		end := min(start+embeddingConcurrency, len(inputs))
		var group sync.WaitGroup
		for at := start; at < end; at++ {
			group.Add(1)
			go func(at int) {
				defer group.Done()
				vectors[at], failures[at] = s.Embed(ctx, inputs[at], purpose)
			}(at)
		}
		group.Wait()
		if err := ctx.Err(); err != nil {
			return nil, nil, err
		}
	}
	return vectors, failures, nil
}

func resolvePath(document *model.Document, path string) any {
	var current any = document
	for segment := range strings.SplitSeq(path, ".") {
		holder, isDocument := current.(*model.Document)
		if !isDocument {
			return nil
		}
		current, _ = codec.HeldValue(holder, segment)
	}
	return current
}

func adapterFailure(err error, targetField string) error {
	if _, isEngineError := narsilerr.As(err); isEngineError {
		return err
	}
	return narsilerr.New(narsilerr.CodeEmbeddingFailed, fmt.Sprintf("Embedding failed for field %q: %s", targetField, err.Error()),
		map[string]any{"field": targetField, "cause": err.Error()})
}

func validateEmbedded(vector []float32, targetField string, dimensions int) error {
	if vector == nil {
		return narsilerr.New(narsilerr.CodeEmbeddingFailed,
			fmt.Sprintf("Adapter returned no vector for field %q, expected %d values", targetField, dimensions),
			map[string]any{"field": targetField, "returnedType": "undefined"})
	}
	if len(vector) != dimensions {
		return narsilerr.New(narsilerr.CodeEmbeddingDimensionMismatch,
			fmt.Sprintf("Adapter returned %d-dimensional vector for field %q, expected %d", len(vector), targetField, dimensions),
			map[string]any{"field": targetField, "expected": dimensions, "actual": len(vector)})
	}
	for at, value := range vector {
		if math.IsNaN(float64(value)) || math.IsInf(float64(value), 0) {
			return narsilerr.New(narsilerr.CodeEmbeddingFailed,
				fmt.Sprintf("Adapter returned vector with %s at index %d for field %q", formatNonFinite(value), at, targetField),
				map[string]any{"field": targetField, "index": at})
		}
	}
	return nil
}

func embeddingVector(raw []float32, dimensions int, field string) ([]float32, error) {
	if len(raw) == dimensions {
		return append([]float32(nil), raw...), nil
	}
	prefix := raw[:dimensions]
	var squared float64
	for _, component := range prefix {
		value := float64(component)
		squared += float64(value * value)
	}
	if squared == 0 {
		return nil, narsilerr.New(CodeEmbeddingFailed,
			fmt.Sprintf("The first %d values of the embedding for field %q are all zero", dimensions, field),
			map[string]any{"field": field, "dimensions": dimensions})
	}
	length := math.Sqrt(squared)
	vector := make([]float32, dimensions)
	for at, value := range prefix {
		vector[at] = float32(float64(value) / length)
	}
	return vector, nil
}

func (s *safeEmbedder) documentVector(raw []float32, field string, config *model.EmbeddingFieldConfig) ([]float32, error) {
	if err := validateEmbedded(raw, field, s.full); err != nil {
		return nil, err
	}
	return embeddingVector(raw, config.Dimensions.Or(s.full), field)
}

func formatNonFinite(value float32) string {
	switch {
	case math.IsNaN(float64(value)):
		return "NaN"
	case value > 0:
		return "Infinity"
	default:
		return "-Infinity"
	}
}

func collectSourceText(document *model.Document, source model.EmbeddingSource, targetField string, documentIndex int) (string, error) {
	parts := make([]string, 0)
	for _, field := range source.Fields() {
		value := resolvePath(document, field)
		if value == nil || value == "" {
			continue
		}
		text, isText := value.(string)
		if !isText {
			return "", narsilerr.New(narsilerr.CodeDocValidationFailed,
				fmt.Sprintf("Embedding source field %q must be a string, got %s", field, typeNameOf(value)),
				map[string]any{"field": field, "targetField": targetField})
		}
		parts = append(parts, text)
	}
	if len(parts) == 0 {
		details := map[string]any{"field": targetField}
		if documentIndex >= 0 {
			details["documentIndex"] = documentIndex
		}
		return "", narsilerr.New(narsilerr.CodeEmbeddingNoSource,
			fmt.Sprintf("All source fields for embedding target %q are missing or empty", targetField), details)
	}
	return strings.Join(parts, "\n"), nil
}

func typeNameOf(value any) string {
	switch value.(type) {
	case bool:
		return "boolean"
	case float64, float32, int, int64, int32, uint, uint64, uint32:
		return "number"
	case string:
		return "string"
	default:
		return "object"
	}
}

func requireMappedVectors(document *model.Document, config *model.EmbeddingFieldConfig, adapterName string) error {
	for _, target := range sortedNames(config.Fields) {
		if resolvePath(document, target) != nil {
			continue
		}
		if adapterName != "" {
			return narsilerr.New(narsilerr.CodeEmbeddingConfigInvalid,
				fmt.Sprintf("The index embeds %q via adapter %q, which is not registered on this engine. Register the adapter or supply the vector on the document.", target, adapterName),
				map[string]any{"field": target, "adapter": adapterName})
		}
		return narsilerr.New(narsilerr.CodeEmbeddingConfigInvalid,
			fmt.Sprintf("The index embeds %q automatically but no embedding adapter is bound. Bind an adapter or supply the vector on the document.", target),
			map[string]any{"field": target})
	}
	return nil
}

func embedDocument(ctx context.Context, document *model.Document, config *model.EmbeddingFieldConfig, embedder *safeEmbedder) error {
	for _, target := range sortedNames(config.Fields) {
		if resolvePath(document, target) != nil {
			continue
		}
		text, err := collectSourceText(document, config.Fields[target], target, -1)
		if err != nil {
			return err
		}
		raw, err := embedder.Embed(ctx, text, model.EmbeddingForDocument)
		if err != nil {
			return adapterFailure(err, target)
		}
		vector, err := embedder.documentVector(raw, target, config)
		if err != nil {
			return err
		}
		codec.PutHeldPath(document, target, vector)
	}
	return nil
}

func isSourceFailure(err error) bool {
	code := narsilerr.CodeOf(err)
	return code == narsilerr.CodeEmbeddingNoSource || code == narsilerr.CodeDocValidationFailed
}

func embedBatch(ctx context.Context, documents []*model.Document, live []bool, config *model.EmbeddingFieldConfig,
	embedder *safeEmbedder) (map[int]error, error) {
	failed := map[int]error{}
	for _, target := range sortedNames(config.Fields) {
		texts := make([]string, 0)
		members := make([]int, 0)
		for at, document := range documents {
			if !live[at] || failed[at] != nil || resolvePath(document, target) != nil {
				continue
			}
			text, err := collectSourceText(document, config.Fields[target], target, at)
			if err != nil {
				if isSourceFailure(err) {
					failed[at] = err
					continue
				}
				return nil, err
			}
			texts = append(texts, text)
			members = append(members, at)
		}
		if len(texts) == 0 {
			continue
		}
		vectors, failures, err := embedder.embedBatch(ctx, texts, model.EmbeddingForDocument)
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err == nil && len(vectors) != len(texts) {
			err = narsilerr.New(narsilerr.CodeEmbeddingFailed,
				fmt.Sprintf("Adapter returned %d vectors for %d inputs on field %q", len(vectors), len(texts), target),
				map[string]any{"field": target, "expected": len(texts), "actual": len(vectors)})
		}
		if err != nil {
			failure := adapterFailure(err, target)
			for _, member := range members {
				failed[member] = failure
			}
			continue
		}
		for at, member := range members {
			if failures != nil && failures[at] != nil {
				failed[member] = adapterFailure(failures[at], target)
				continue
			}
			vector, err := embedder.documentVector(vectors[at], target, config)
			if err != nil {
				failed[member] = err
				continue
			}
			codec.PutHeldPath(documents[member], target, vector)
		}
	}
	return failed, nil
}
