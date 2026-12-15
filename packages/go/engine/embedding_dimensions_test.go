package engine_test

import (
	"context"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/assetcorp/narsil/packages/go/engine"
)

type coordinateAdapter struct {
	minimum int
	full    int
	queries atomic.Int32
}

func (a *coordinateAdapter) Dimensions() int {
	return a.full
}

func (a *coordinateAdapter) MinDimensions() int {
	return a.minimum
}

func (a *coordinateAdapter) Embed(ctx context.Context, input string, purpose engine.EmbeddingPurpose) ([]float32, error) {
	if purpose == engine.EmbeddingForQuery {
		a.queries.Add(1)
	}
	var vector []float32
	for _, part := range strings.Fields(input) {
		value, err := strconv.ParseFloat(part, 32)
		if err != nil {
			return nil, err
		}
		vector = append(vector, float32(value))
	}
	return vector, ctx.Err()
}

func (a *coordinateAdapter) EmbedBatch(ctx context.Context, inputs []string, purpose engine.EmbeddingPurpose) ([][]float32, error) {
	vectors := make([][]float32, len(inputs))
	for i, input := range inputs {
		vector, err := a.Embed(ctx, input, purpose)
		if err != nil {
			return nil, err
		}
		vectors[i] = vector
	}
	return vectors, nil
}

func coordinateConfig(dimensions int) engine.IndexConfig {
	return engine.IndexConfig{
		Schema: engine.Schema{"title": engine.FieldString, "embedding": engine.VectorFieldType(dimensions)},
		Embedding: &engine.EmbeddingFieldConfig{
			Adapter: engine.NamedEmbeddingAdapter("coordinates"), Dimensions: engine.Some(dimensions),
			Fields: map[string]engine.EmbeddingSource{"embedding": engine.EmbedField("title")},
		},
	}
}

func requireCoordinates(t *testing.T, n *engine.Narsil, index, id string, want []float32) {
	t.Helper()
	doc, found, err := n.Get(t.Context(), index, id, engine.ReturnVectors(true))
	if err != nil || !found {
		t.Fatalf("cannot read %s in %s: %v", id, index, err)
	}
	got, ok := returnedEmbedding(doc)
	if !ok || !slices.Equal(got, want) {
		t.Fatalf("%s in %s holds %v, want %v", id, index, got, want)
	}
}

func coordinateQuery(text string) engine.QueryParams {
	return engine.QueryParams{Vector: &engine.VectorQueryConfig{Field: "embedding", Text: engine.Some(text),
		Metric: engine.MetricEuclidean, Similarity: engine.Some(0.99)}}
}

func TestEmbeddingDimensionsAcrossMergedSearches(t *testing.T) {
	ctx := t.Context()
	adapter := &coordinateAdapter{minimum: 2, full: 4}
	n := openPlainEngine(t, engine.Config{EmbeddingAdapters: map[string]engine.EmbeddingAdapter{"coordinates": adapter}})
	request := engine.MultiQuery{Mode: engine.Merged, Merge: &engine.MergeOptions{Ranking: engine.Rank}}
	const point = "3 4 12 84"
	for i, want := range [][]float32{{0.6, 0.8}, {3.0 / 13, 4.0 / 13, 12.0 / 13}, {3, 4, 12, 84}} {
		name := []string{"plane", "space", "time"}[i]
		config := coordinateConfig(len(want))
		if err := n.CreateIndex(ctx, name, config); err != nil {
			t.Fatal(err)
		}
		config.Embedding.Dimensions = engine.Some(10)
		delete(config.Embedding.Fields, "embedding")
		if _, err := n.Insert(ctx, name, engine.NewDocument().Set("title", point), name, engine.InsertOptions{}); err != nil {
			t.Fatal(err)
		}
		requireCoordinates(t, n, name, name, want)
		request.Searches = append(request.Searches, engine.SearchTarget{Index: name, Query: coordinateQuery(point)})
	}
	for i := int32(1); i <= 2; i++ {
		result := mergedPage(t, n, request)
		if result.Count != 3 || len(result.Hits) != 3 || adapter.queries.Load() != i {
			t.Fatalf("merged search returned %v after %d queries", result, adapter.queries.Load())
		}
		slices.Reverse(request.Searches)
	}
	request.Merge.Ranking = engine.Score
	if _, err := n.MultiQuery(ctx, request); engine.ErrorCode(err) != engine.CodeSearchInvalidMode {
		t.Fatalf("score comparison between different vector lengths returned %v", err)
	}
}

func TestEmbeddingDimensionsValidateTheWholeResponse(t *testing.T) {
	ctx := t.Context()
	adapter := &coordinateAdapter{minimum: 2, full: 4}
	n := openPlainEngine(t, engine.Config{Embedding: adapter})
	config := coordinateConfig(2)
	config.Embedding.Adapter = engine.EmbeddingAdapterRef{}
	if err := n.CreateIndex(ctx, "plane", config); err != nil {
		t.Fatal(err)
	}
	docs := []*engine.Document{
		engine.NewDocument().Set("id", "large").Set("title", "3.8029518e30 5.0706024e30 12 84"),
		engine.NewDocument().Set("id", "zero").Set("title", "0 0 3 4"),
		engine.NewDocument().Set("title", "1 0 0 NaN"),
		engine.NewDocument().Set("id", "short").Set("title", "3 4"),
		engine.NewDocument().Set("id", "provided").Set("embedding", []float32{3, 4}),
		engine.NewDocument().Set("id", "tiny").Set("title", "1e-40 0 3 4"),
	}
	result, err := n.InsertBatch(ctx, "plane", docs, engine.InsertOptions{})
	if err != nil || len(result.Failed) != 3 || len(result.Succeeded) != 3 {
		t.Fatalf("batch returned %+v, %v", result, err)
	}
	for i, id := range []string{"zero", "", "short"} {
		code := engine.CodeEmbeddingFailed
		if id == "short" {
			code = engine.CodeEmbeddingDimensionMismatch
		}
		if result.Failed[i].DocID != id || result.Failed[i].Err.Code != code {
			t.Fatalf("unexpected refusal %+v", result.Failed[i])
		}
	}
	requireCoordinates(t, n, "plane", "large", []float32{0.6, 0.8})
	requireCoordinates(t, n, "plane", "tiny", []float32{1, 0})
	requireCoordinates(t, n, "plane", "provided", []float32{3, 4})
	for input, code := range map[string]string{
		"0 0 3 4": engine.CodeEmbeddingFailed, "3 4 12 +Inf": engine.CodeEmbeddingFailed,
		"3 4": engine.CodeEmbeddingDimensionMismatch,
	} {
		if _, err := n.Query(ctx, "plane", coordinateQuery(input)); engine.ErrorCode(err) != code {
			t.Fatalf("query for %q returned %v", input, err)
		}
		if err := n.Update(ctx, "plane", "provided", engine.NewDocument().Set("title", input), engine.WriteOptions{}); engine.ErrorCode(err) != code {
			t.Fatalf("update with %q returned %v", input, err)
		}
	}
	requireCoordinates(t, n, "plane", "provided", []float32{3, 4})
	raw := []float32{3, 4, 12, 84}
	if _, err := n.Insert(ctx, "plane", engine.NewDocument().Set("embedding", raw), "long", engine.InsertOptions{}); err == nil {
		t.Fatal("the index accepted a raw document vector of the wrong length")
	}
	if _, err := n.Query(ctx, "plane", engine.QueryParams{Vector: &engine.VectorQueryConfig{Field: "embedding", Value: raw}}); engine.ErrorCode(err) != engine.CodeVectorDimensionMismatch {
		t.Fatalf("the raw query returned %v", err)
	}
}

func TestEmbeddingDimensionsSurviveRecoveryAndRestore(t *testing.T) {
	ctx := t.Context()
	config := engine.Config{EmbeddingAdapters: map[string]engine.EmbeddingAdapter{"coordinates": &coordinateAdapter{minimum: 2, full: 4}},
		Durability: &engine.DurabilityConfig{Directory: t.TempDir(), Mode: engine.DurabilitySync}}
	n := openPlainEngine(t, config)
	for _, name := range []string{"short", "full", "default"} {
		settings := coordinateConfig(4)
		switch name {
		case "short":
			settings = coordinateConfig(2)
		case "default":
			settings.Embedding.Dimensions = engine.Optional[int]{}
		}
		if err := n.CreateIndex(ctx, name, settings); err != nil {
			t.Fatal(err)
		}
		if _, err := n.Insert(ctx, name, engine.NewDocument().Set("title", "3 4 12 84"), "station", engine.InsertOptions{}); err != nil {
			t.Fatal(err)
		}
	}
	short := snapshotOf(t, n, "short")
	full := snapshotOf(t, n, "full")
	legacy := snapshotOf(t, n, "default")
	if err := n.Shutdown(ctx); err != nil {
		t.Fatal(err)
	}
	config.EmbeddingAdapters = map[string]engine.EmbeddingAdapter{"coordinates": &coordinateAdapter{minimum: 3, full: 4}}
	if opened, err := engine.New(ctx, config); engine.ErrorCode(err) != engine.CodeEmbeddingDimensionMismatch {
		if opened != nil {
			_ = opened.Shutdown(ctx)
		}
		t.Fatalf("incompatible recovery returned %v", err)
	}
	config.EmbeddingAdapters = nil
	config.Lifecycle = &engine.IndexLifecycleConfig{}
	reopened := openPlainEngine(t, config)
	if err := reopened.RegisterEmbeddingAdapter("coordinates", &coordinateAdapter{minimum: 3, full: 4}); engine.ErrorCode(err) != engine.CodeEmbeddingDimensionMismatch {
		t.Fatalf("rebinding a closed index returned %v", err)
	}
	if err := reopened.RegisterEmbeddingAdapter("coordinates", &coordinateAdapter{minimum: 2, full: 4}); err != nil {
		t.Fatal(err)
	}
	requireCoordinates(t, reopened, "short", "station", []float32{0.6, 0.8})
	longer := &coordinateAdapter{minimum: 2, full: 5}
	if err := reopened.RegisterEmbeddingAdapter("coordinates", longer); engine.ErrorCode(err) != engine.CodeEmbeddingDimensionMismatch {
		t.Fatalf("rebinding an implicit length returned %v", err)
	}
	if result, err := reopened.Preflight(ctx, "short", coordinateQuery("3 4 12 84")); err != nil || result.Count != 1 {
		t.Fatalf("the earlier adapter returned %+v, %v", result, err)
	}
	if err := reopened.DropIndex(ctx, "default"); err != nil {
		t.Fatal(err)
	}
	if err := reopened.RegisterEmbeddingAdapter("coordinates", longer); err != nil {
		t.Fatal(err)
	}
	if err := restoreArchive(reopened, "full", legacy); engine.ErrorCode(err) != engine.CodeEmbeddingDimensionMismatch {
		t.Fatalf("restore with an incompatible implicit length returned %v", err)
	}
	for name, archive := range map[string][]byte{"short": short, "full": full} {
		if err := restoreArchive(reopened, name, archive); err != nil {
			t.Fatal(err)
		}
		if _, err := reopened.Insert(ctx, name, engine.NewDocument().Set("title", "3 4 12 84 1"), "new", engine.InsertOptions{}); err != nil {
			t.Fatal(err)
		}
	}
	requireCoordinates(t, reopened, "short", "new", []float32{0.6, 0.8})
	requireCoordinates(t, reopened, "full", "new", []float32{3 / 85.0, 4 / 85.0, 12 / 85.0, 84 / 85.0})
}

func TestEmbeddingDimensionsRejectInvalidLengths(t *testing.T) {
	ctx := t.Context()
	n := openPlainEngine(t, engine.Config{})
	for _, minimum := range []int{0, 5} {
		if err := n.RegisterEmbeddingAdapter("coordinates", &coordinateAdapter{minimum: minimum, full: 4}); engine.ErrorCode(err) != engine.CodeEmbeddingConfigInvalid {
			t.Fatalf("minimum %d returned %v", minimum, err)
		}
	}
	for _, size := range []int{-1, 0, 1, 5} {
		config := coordinateConfig(max(1, size))
		config.Embedding.Adapter = engine.UseEmbeddingAdapter(&coordinateAdapter{minimum: 2, full: 4})
		config.Embedding.Dimensions = engine.Some(size)
		code := engine.CodeEmbeddingDimensionMismatch
		if size < 1 {
			code = engine.CodeEmbeddingConfigInvalid
		}
		if err := n.CreateIndex(ctx, "plane", config); engine.ErrorCode(err) != code {
			t.Fatalf("size %d returned %v", size, err)
		}
	}
	config := coordinateConfig(2)
	config.Embedding.Adapter = engine.UseEmbeddingAdapter(fixedEmbedder([]float32{3, 4, 12, 84}))
	if err := n.CreateIndex(ctx, "plane", config); engine.ErrorCode(err) != engine.CodeEmbeddingDimensionMismatch {
		t.Fatalf("a fixed adapter returned %v", err)
	}
	config.Embedding.Adapter = engine.UseEmbeddingAdapter(&coordinateAdapter{minimum: 1, full: 4})
	config.Schema["other"] = engine.VectorFieldType(3)
	config.Embedding.Fields["other"] = engine.EmbedField("title")
	if err := n.CreateIndex(ctx, "plane", config); engine.ErrorCode(err) != engine.CodeEmbeddingDimensionMismatch {
		t.Fatalf("inconsistent mapped fields returned %v", err)
	}
}

type restoringCoordinates struct {
	*coordinateAdapter
	engine   *engine.Narsil
	archive  []byte
	restored atomic.Bool
}

func (a *restoringCoordinates) Embed(ctx context.Context, input string, purpose engine.EmbeddingPurpose) ([]float32, error) {
	if a.restored.CompareAndSwap(false, true) {
		if err := restoreArchive(a.engine, "locations", a.archive); err != nil {
			return nil, err
		}
	}
	return a.coordinateAdapter.Embed(ctx, input, purpose)
}

func TestEmbeddingDimensionsFollowARestoreDuringAWrite(t *testing.T) {
	n := startedForCallbacks(t, true)
	ctx := t.Context()
	adapter := &restoringCoordinates{coordinateAdapter: &coordinateAdapter{minimum: 2, full: 4}, engine: n}
	if err := n.RegisterEmbeddingAdapter("coordinates", adapter); err != nil {
		t.Fatal(err)
	}
	for name, size := range map[string]int{"locations": 2, "space": 3} {
		if err := n.CreateIndex(ctx, name, coordinateConfig(size)); err != nil {
			t.Fatal(err)
		}
	}
	adapter.archive = snapshotOf(t, n, "space")
	id, err := finishedWithin(t, "insert during restore", func() (string, error) {
		return n.Insert(ctx, "locations", engine.NewDocument().Set("title", "3 4 12 84"), "station", engine.InsertOptions{})
	})
	if err != nil {
		t.Fatal(err)
	}
	requireCoordinates(t, n, "locations", id, []float32{3.0 / 13, 4.0 / 13, 12.0 / 13})
}

type expandingCoordinates struct {
	*coordinateAdapter
	beforeRegistration func() error
}

func (a *expandingCoordinates) MinDimensions() int {
	if err := a.beforeRegistration(); err != nil {
		panic(err)
	}
	return a.minimum
}

func TestEmbeddingDimensionsCheckIndexesCreatedDuringRegistration(t *testing.T) {
	n := startedForCallbacks(t, false)
	ctx := t.Context()
	for _, name := range []string{"west", "coordinates", "east", "coordinates"} {
		if err := n.RegisterEmbeddingAdapter(name, &coordinateAdapter{minimum: 2, full: 4}); err != nil {
			t.Fatal(err)
		}
	}
	replacement := &expandingCoordinates{coordinateAdapter: &coordinateAdapter{minimum: 3, full: 5}, beforeRegistration: func() error {
		return n.CreateIndex(ctx, "plane", coordinateConfig(2))
	}}
	_, err := finishedWithin(t, "register during index creation", func() (struct{}, error) {
		return struct{}{}, n.RegisterEmbeddingAdapter("coordinates", replacement)
	})
	problem, ok := engine.AsError(err)
	if !ok || problem.Code != engine.CodeEmbeddingDimensionMismatch || problem.Details["indexName"] != "plane" {
		t.Fatalf("replacing the adapter returned %v", err)
	}
	if _, err := n.Insert(ctx, "plane", engine.NewDocument().Set("title", "3 4 12 84"), "station", engine.InsertOptions{}); err != nil {
		t.Fatal(err)
	}
	requireCoordinates(t, n, "plane", "station", []float32{0.6, 0.8})
	settings := coordinateConfig(2)
	settings.Embedding.Adapter = engine.NamedEmbeddingAdapter("missing")
	for range 2 {
		problem, ok := engine.AsError(n.CreateIndex(ctx, "other", settings))
		if !ok || problem.Code != engine.CodeEmbeddingConfigInvalid {
			t.Fatalf("an unknown adapter returned %v", problem)
		}
		available, ok := problem.Details["available"].([]string)
		if !ok || !slices.Equal(available, []string{"west", "coordinates", "east"}) {
			t.Fatalf("available adapters were %v", problem.Details["available"])
		}
		available[0] = "changed"
	}
}

type delayedCoordinates struct {
	*coordinateAdapter
	started chan struct{}
	resume  chan error
}

func (a *delayedCoordinates) Embed(ctx context.Context, input string, purpose engine.EmbeddingPurpose) ([]float32, error) {
	close(a.started)
	if err := <-a.resume; err != nil {
		return nil, err
	}
	return a.coordinateAdapter.Embed(ctx, input, purpose)
}

func TestEmbeddingDimensionsDuringConcurrentReplacement(t *testing.T) {
	n := startedForCallbacks(t, false)
	ctx := t.Context()
	adapter := &delayedCoordinates{&coordinateAdapter{minimum: 2, full: 4}, make(chan struct{}), make(chan error, 1)}
	if err := n.RegisterEmbeddingAdapter("coordinates", adapter); err != nil {
		t.Fatal(err)
	}
	if err := n.CreateIndex(ctx, "plane", coordinateConfig(2)); err != nil {
		t.Fatal(err)
	}
	go func() {
		select {
		case <-ctx.Done():
		case <-adapter.started:
			adapter.resume <- n.RegisterEmbeddingAdapter("coordinates", fixedEmbedder([]float32{0, 1}))
		}
	}()
	id, err := finishedWithin(t, "insert while rebinding", func() (string, error) {
		return n.Insert(ctx, "plane", engine.NewDocument().Set("title", "3 4 12 84"), "station", engine.InsertOptions{})
	})
	if err != nil {
		t.Fatal(err)
	}
	requireCoordinates(t, n, "plane", id, []float32{0, 1})
}
