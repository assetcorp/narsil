package engine

import (
	"context"

	"github.com/assetcorp/narsil/packages/go/engine/internal/index"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
)

func (entry *indexEntry) attachHitVectors(ctx context.Context, result *model.QueryResult,
	requested model.DocumentProjection) error {
	vectorFields := entry.vectorFieldsOf(requested)
	if vectorFields.none() {
		return nil
	}
	for _, hit := range result.Hits {
		if err := entry.attachVectorsUnder(ctx, hit.Document, hit.ID, vectorFields); err != nil {
			return err
		}
	}
	for _, group := range result.Groups {
		for _, hit := range group.Hits {
			if err := entry.attachVectorsUnder(ctx, hit.Document, hit.ID, vectorFields); err != nil {
				return err
			}
		}
	}
	return nil
}

func (n *Narsil) queryPinned(ctx context.Context, entry *indexEntry, target *index.Index, resolved model.QueryParams,
	options index.QueryOptions) (model.QueryResult, error) {
	pinned, unpin, err := target.Pin(ctx)
	if err != nil {
		return model.QueryResult{}, err
	}
	defer unpin()
	result, err := target.QueryWith(pinned, resolved, options)
	if err != nil {
		return model.QueryResult{}, err
	}
	if err := entry.attachHitVectors(pinned, &result, resolved.Document); err != nil {
		return model.QueryResult{}, err
	}
	return result, nil
}

func (n *Narsil) prepareSearch(ctx context.Context, indexName string, entry *indexEntry, release func(),
	params model.QueryParams) (*indexEntry, func(), model.QueryParams, index.QueryOptions, error) {
	if err := index.RequireUsableVectorSettings(&params); err != nil {
		release()
		return nil, releasedNothing, params, index.QueryOptions{}, err
	}
	hooked := n.plugins.hasHook(hookBeforeSearch)
	if hooked {
		var err error
		entry, release, err = n.holderOf(indexName).outside(release, func() error {
			var hookErr error
			params, hookErr = n.beforeSearch(ctx, indexName, params)
			return hookErr
		})
		if err != nil {
			release()
			return nil, releasedNothing, params, index.QueryOptions{}, err
		}
	}
	options := index.QueryOptions{CursorParams: model.Some(params), PhraseReady: entry.phraseReady,
		RestrictPins: hooked && len(params.Pinned) > 0 && params.Filters != nil}
	return entry, release, index.WithRerankQueryText(params), options, nil
}

func (n *Narsil) beforeSearch(ctx context.Context, indexName string, params model.QueryParams) (model.QueryParams, error) {
	hooked := params
	err := n.plugins.search(ctx, hookBeforeSearch, &model.SearchContext{IndexName: indexName, Params: &hooked})
	return hooked, err
}

func (n *Narsil) afterSearch(ctx context.Context, indexName string, params model.QueryParams, result model.QueryResult) {
	if !n.plugins.hasHook(hookAfterSearch) {
		return
	}
	observed := result
	observed.Hits = append([]model.Hit(nil), result.Hits...)
	_ = n.plugins.search(ctx, hookAfterSearch, &model.SearchContext{IndexName: indexName, Params: &params, Results: &observed})
}

func (n *Narsil) Query(ctx context.Context, indexName string, params QueryParams) (QueryResult, error) {
	entry, release, err := n.acquire(indexName)
	if err != nil {
		return model.QueryResult{}, err
	}
	entry, release, hooked, options, err := n.prepareSearch(ctx, indexName, entry, release, params)
	if err != nil {
		return model.QueryResult{}, err
	}
	result, resolved, release, err := n.answerQuery(ctx, indexName, entry, release, hooked, options)
	if err != nil {
		return model.QueryResult{}, err
	}
	release()
	n.afterSearch(ctx, indexName, resolved, result)
	return result, nil
}

func (n *Narsil) Preflight(ctx context.Context, indexName string, params QueryParams) (PreflightResult, error) {
	entry, release, err := n.acquire(indexName)
	if err != nil {
		return model.PreflightResult{}, err
	}
	entry, release, hooked, _, err := n.prepareSearch(ctx, indexName, entry, release, params)
	if err != nil {
		return model.PreflightResult{}, err
	}
	entry, release, embedded, err := n.embedForQuery(ctx, indexName, entry, release, hooked, nil)
	if err != nil {
		return model.PreflightResult{}, err
	}
	defer release()
	result, stale, err := readUnderOneAnalysis(ctx, n, entry, func(target *index.Index) (model.PreflightResult, error) {
		return target.PreflightWith(ctx, embedded.params, index.QueryOptions{PhraseReady: entry.phraseReady})
	})
	if err != nil {
		return model.PreflightResult{}, err
	}
	result.AnalysisStale = stale
	return result, nil
}

func readUnderOneAnalysis[R any](ctx context.Context, n *Narsil, entry *indexEntry, read func(*index.Index) (R, error)) (R, bool, error) {
	return readUnderOneAnalysisDiscarding(ctx, n, entry, read, nil)
}

func readUnderOneAnalysisDiscarding[R any](ctx context.Context, n *Narsil, entry *indexEntry, read func(*index.Index) (R, error),
	discard func(R)) (R, bool, error) {
	for {
		target := entry.index()
		stale := entry.analysisIsStale()
		var result R
		err := n.workers.run(ctx, entry, func() error {
			var readErr error
			result, readErr = read(target)
			return readErr
		})
		unchanged := entry.index() == target
		if err != nil && unchanged {
			return result, false, queryTokensRefused(err)
		}
		if err == nil && unchanged && entry.analysisIsStale() == stale {
			return result, stale, nil
		}
		if err == nil && discard != nil {
			discard(result)
		}
		if ctxErr := ctx.Err(); ctxErr != nil {
			return result, false, ctxErr
		}
	}
}
