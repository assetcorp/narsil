package engine_test

import (
	"context"
	"math"
	"testing"

	"github.com/assetcorp/narsil/packages/go/engine"
)

func mergedPage(t *testing.T, n *engine.Narsil, request engine.MultiQuery) *engine.MergedResult {
	t.Helper()
	answer, err := n.MultiQuery(context.Background(), request)
	if err != nil || answer.Merged == nil {
		t.Fatalf("merged search failed: %v", err)
	}
	return answer.Merged
}

func TestMultiSearchUsesUnfilteredStatisticsAndKeepsSourceIdentity(t *testing.T) {
	ctx := context.Background()
	n := openPlainEngine(t, engine.Config{})
	request := engine.MultiQuery{Mode: engine.Merged, Merge: &engine.MergeOptions{Limit: engine.Some(1)}}
	for i, name := range []string{"editions", "catalogue"} {
		field := []string{"caption", "title"}[i]
		createSpreadIndex(t, n, name, engine.Schema{field: engine.FieldString, "cost": engine.FieldNumber, "series": engine.FieldEnum}, 2)
		doc := func(id, title, series string, cost int) *engine.Document {
			return engine.NewDocument().Set("id", id).Set(field, title).Set("series", series).Set("cost", cost)
		}
		docs := []*engine.Document{doc("42", "harbour", "coasts", 2)}
		if i == 0 {
			docs = append(docs, doc("43", "harbour lights", "islands", 1), doc("44", "harbour", "notes", 0))
		} else {
			docs = append(docs, doc("45", "railway", "city", 2))
		}
		insertEvery(t, n, name, docs)
		request.Searches = append(request.Searches, engine.SearchTarget{Index: name, FieldMap: map[string]string{"heading": field},
			Query: engine.QueryParams{Term: "harbour", Document: engine.IncludeFields(field), IncludeScoreComponents: true, Filters: &engine.FilterExpression{Fields: map[string]engine.FieldFilter{"cost": {Gt: engine.NumberBound(0)}}}}})
	}
	first := mergedPage(t, n, request)
	if first.Count != 3 || !first.CountExact || first.Coverage.TotalPartitions != 4 || len(first.Hits) != 1 || first.Hits[0].Index != "catalogue" || first.Hits[0].ID != "42" || first.Cursor == "" {
		t.Fatalf("unexpected first page %+v", first)
	}
	want := singleTokenScore(5, 4, 6.0/5)
	if got := first.Hits[0].Score.Or(0); math.Abs(got-want) > 1e-6 || first.Hits[0].ScoreComponents == nil {
		t.Fatalf("global score %v, want %v", got, want)
	}
	request.Merge.SearchAfter = engine.Some(first.Cursor)
	request.Merge.Limit = engine.Some(2)
	next := mergedPage(t, n, request)
	if len(next.Hits) != 2 || next.Hits[0].Index != "editions" || next.Hits[0].ID != "42" || next.Hits[1].ID != "43" || next.Cursor != "" {
		t.Fatalf("unexpected second page %+v", next)
	}
	request.Merge = &engine.MergeOptions{Sort: []engine.SortField{{Field: "cost", Direction: engine.SortAscending}}, Facets: engine.FacetConfig{"series": {Limit: engine.Some(1)}}, Group: &engine.GroupConfig{Fields: []string{"series"}, MaxPerGroup: engine.Some(2)}, Limit: engine.Some(1)}
	sorted := mergedPage(t, n, request)
	facet := sorted.Facets["series"]
	if len(sorted.Hits) != 1 || sorted.Hits[0].ID != "43" || sorted.Hits[0].Score.IsSet() || len(sorted.Groups) != 2 || sorted.Groups[0].Values["series"] != "islands" || len(sorted.Groups[1].Hits) != 2 || sorted.Groups[1].Hits[0].Index != "catalogue" || len(facet.Values) != 1 || facet.Values[0].Count != 2 || facet.ErrorBound != 1 {
		t.Fatalf("incorrect groups or facets %+v", sorted)
	}
	if _, ok := sorted.Groups[0].Hits[0].Document.Get("cost"); ok {
		t.Fatal("the group exposed an excluded field")
	}
	request.Merge.SearchAfter = engine.Some(sorted.Cursor)
	sorted = mergedPage(t, n, request)
	if len(sorted.Hits) != 1 || sorted.Hits[0].Index != "catalogue" || sorted.Hits[0].ID != "42" {
		t.Fatalf("sorted page skipped a tied hit %+v", sorted)
	}
	if err := n.DropIndex(ctx, "editions"); err != nil {
		t.Fatal(err)
	}
	createSpreadIndex(t, n, "editions", engine.Schema{"caption": engine.FieldString, "cost": engine.FieldNumber, "series": engine.FieldEnum}, 1)
	if _, err := n.MultiQuery(ctx, request); engine.ErrorCode(err) != engine.CodeSearchInvalidCursor {
		t.Fatalf("cursor survived recreation: %v", err)
	}
}

func TestMultiSearchFusesEqualIDsAndPagesPins(t *testing.T) {
	ctx := context.Background()
	n := openPlainEngine(t, engine.Config{VectorSpaces: map[string]map[string]string{"products": {"v": "shelf"}, "articles": {"v": "shelf"}}})
	request := engine.MultiQuery{Mode: engine.Merged}
	for i, name := range []string{"products", "articles"} {
		createSpreadIndex(t, n, name, engine.Schema{"title": engine.FieldString, "v": engine.VectorFieldType(2)}, 1)
		title := []string{"compass", "compass brass"}[i]
		vector := [][]float32{{0, 1}, {1, 0}}[i]
		insertEvery(t, n, name, []*engine.Document{engine.NewDocument().Set("id", "42").Set("title", title).Set("v", vector)})
		request.Searches = append(request.Searches, engine.SearchTarget{Index: name, Query: engine.QueryParams{Term: "compass", Vector: &engine.VectorQueryConfig{Field: "v", Value: []float32{1, 0}}, Document: engine.ReturnVectors(true)}})
	}
	for _, strategy := range []engine.HybridStrategy{engine.HybridLinear, engine.HybridRRF} {
		request.Merge = &engine.MergeOptions{Hybrid: &engine.HybridConfig{Depth: engine.Some(2), Strategy: strategy}, Limit: engine.Some(1)}
		want := 0.5
		if strategy == engine.HybridRRF {
			want = 1.0/61 + 1.0/62
		}
		for _, expected := range []string{"articles", "products"} {
			page := mergedPage(t, n, request)
			if page.Count != 2 || !page.CountExact || len(page.Hits) != 1 || page.Hits[0].Index != expected || math.Abs(page.Hits[0].Score.Or(0)-want) > 1e-12 {
				t.Fatalf("incorrect %s page %+v", strategy, page)
			}
			if _, ok := page.Hits[0].Document.Get("v"); !ok {
				t.Fatal("missing projected vector")
			}
			request.Merge.SearchAfter = engine.Some(page.Cursor)
		}
	}
	request.Merge = &engine.MergeOptions{Ranking: engine.Rank, Limit: engine.Some(1), Pinned: []engine.IndexedPin{{Index: "products", DocID: "42"}, {Index: "products", DocID: "42", Position: 1}}}
	for i := range request.Searches {
		request.Searches[i].Query.Vector = nil
	}
	pinned := mergedPage(t, n, request)
	if pinned.Count != 2 || len(pinned.Hits) != 1 || pinned.Hits[0].Index != "products" || pinned.Hits[0].Score.Or(-1) != 0 || pinned.Cursor == "" {
		t.Fatalf("incorrect pin %+v", pinned)
	}
	request.Merge.SearchAfter = engine.Some(pinned.Cursor)
	next := mergedPage(t, n, request)
	if len(next.Hits) != 1 || next.Hits[0].Index != "articles" || next.Hits[0].Score.Or(0) != 1.0/61 || next.Cursor != "" {
		t.Fatalf("incorrect rank after pin %+v", next)
	}
	request.Mode, request.Merge = engine.Independent, nil
	request.Searches = append(request.Searches, engine.SearchTarget{Index: "absent"}, request.Searches[0])
	independent, err := n.MultiQuery(ctx, request)
	if err != nil || len(independent.Results) != 4 || independent.Results[2].Error == nil || independent.Results[2].Error.Code != engine.CodeIndexNotFound || independent.Results[3].Result == nil {
		t.Fatalf("independent results %+v, %v", independent, err)
	}
}

func TestMultiSearchRestrictsAdapterInputsAndPins(t *testing.T) {
	ctx := context.Background()
	embeddings := 0
	adapter := &callbackEmbedder{dimensions: 2, embed: func(input string) ([]float32, error) {
		if input == "coast" {
			embeddings++
		}
		return []float32{1, 0}, nil
	}}
	plugin := engine.Plugin{Name: "visibility", BeforeSearch: func(_ context.Context, search *engine.SearchContext) error {
		search.Params.Filters = &engine.FilterExpression{Fields: map[string]engine.FieldFilter{"public": {Eq: engine.BooleanValue(true)}}}
		return nil
	}}
	n := openPlainEngine(t, engine.Config{Plugins: []engine.Plugin{plugin}, EmbeddingAdapters: map[string]engine.EmbeddingAdapter{"coast": adapter}})
	request := engine.MultiQuery{Mode: engine.Merged, Merge: &engine.MergeOptions{Rerank: &engine.RerankConfig{Adapter: "length", Fields: []string{"title"}}, Pinned: []engine.IndexedPin{{Index: "maps", DocID: "secret"}}}}
	for _, name := range []string{"maps", "charts"} {
		config := embeddedTitleConfig("coast")
		config.TextStorage = ""
		config.Schema["public"] = engine.FieldBoolean
		if err := n.CreateIndex(ctx, name, config); err != nil {
			t.Fatal(err)
		}
		insertEvery(t, n, name, []*engine.Document{engine.NewDocument().Set("id", "secret").Set("title", "restricted").Set("public", false), engine.NewDocument().Set("id", "open").Set("title", name).Set("public", true)})
		request.Searches = append(request.Searches, engine.SearchTarget{Index: name, Query: engine.QueryParams{Vector: &engine.VectorQueryConfig{Field: "embedding", Text: engine.Some("coast")}}})
	}
	batch, err := n.MultiQuery(ctx, engine.MultiQuery{Searches: []engine.SearchTarget{
		{Index: "maps", Query: engine.QueryParams{Term: "maps", Pinned: []engine.PinnedDocument{{DocID: "secret"}}}},
	}})
	if err != nil || len(batch.Results) != 1 || batch.Results[0].Result == nil {
		t.Fatalf("independent result %+v, %v", batch, err)
	}
	if result := batch.Results[0].Result; result.Count != 1 || len(result.Hits) != 1 || result.Hits[0].ID != "open" {
		t.Fatalf("unexpected visible documents %+v", result)
	}
	rerank := &callbackReranker{rerank: func(query string, documents []string) ([]float64, error) {
		if query != "coast" || len(documents) != 2 || documents[0] != "charts" || documents[1] != "maps" {
			return nil, context.Canceled
		}
		if err := n.DropIndex(ctx, "maps"); err != nil {
			return nil, err
		}
		return []float64{1, 2}, nil
	}}
	if err := n.RegisterRerankAdapter("length", rerank); err != nil {
		t.Fatal(err)
	}
	request.Merge.Limit = engine.Some(0)
	if empty := mergedPage(t, n, request); embeddings != 1 || len(empty.Hits) != 0 || empty.Count != 2 || empty.Cursor != "" {
		t.Fatalf("unexpected count-only page %+v", empty)
	}
	request.Merge.Limit = engine.Some(2)
	answer, err := finishedWithin(t, "merged reranking", func() (engine.MultiResult, error) { return n.MultiQuery(ctx, request) })
	if err != nil {
		t.Fatal(err)
	}
	page := answer.Merged
	if embeddings != 2 || page.Count != 2 || len(page.Hits) != 2 || page.Hits[0].Index != "maps" || page.Hits[0].ID != "open" || page.Hits[0].Score.Or(0) != 2 {
		t.Fatalf("embeddings %d, page %+v", embeddings, page)
	}
}
