package engine

import (
	"context"
	"math"
	"sync/atomic"
	"time"

	"github.com/assetcorp/narsil/packages/go/engine/internal/index"
	"github.com/assetcorp/narsil/packages/go/engine/internal/index/cursor"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
)

func multiInvalid(message string) error {
	return narsilerr.New(narsilerr.CodeConfigInvalid, message, nil)
}

func misplaced(q QueryParams) bool {
	return q.Sort != nil || q.Facets != nil || q.Group != nil || q.Hybrid != nil || q.Rerank != nil ||
		q.IncludeScores || q.Limit.IsSet() || q.Offset != 0 || q.SearchAfter.IsSet() || q.Pinned != nil
}

func validateMulti(request MultiQuery) error {
	if len(request.Searches) == 0 || len(request.Searches) > MaxSearches {
		return multiInvalid("A multi-search needs between one and 32 searches")
	}
	if request.Mode != "" && request.Mode != Independent && request.Mode != Merged {
		return multiInvalid("Unknown multi-search mode")
	}
	var merge MergeOptions
	if request.Merge != nil {
		if request.Mode != Merged {
			return multiInvalid("Independent searches cannot set merge")
		}
		merge = *request.Merge
	}
	if merge.Ranking != "" && merge.Ranking != Score && merge.Ranking != Rank {
		return multiInvalid("Unknown ranking")
	}
	if k, set := merge.K.Get(); set && (merge.Ranking != Rank || k < 1 || uint64(k) > math.MaxUint32) {
		return multiInvalid("Only rank order accepts a positive 32-bit rank constant")
	}
	seen := map[string]bool{}
	for _, target := range request.Searches {
		if err := validateIndexName(target.Index); err != nil {
			return err
		}
		if request.Mode != Merged {
			if target.FieldMap != nil || target.Weight.IsSet() {
				return multiInvalid("Independent searches cannot set fieldMap or weight")
			}
			continue
		}
		if seen[target.Index] || misplaced(target.Query) {
			return multiInvalid("Merged searches need distinct indexes and shared options in merge")
		}
		seen[target.Index] = true
		if weight, set := target.Weight.Get(); set && (merge.Ranking != Rank || !(weight > 0) || math.IsInf(weight, 0)) {
			return multiInvalid("Only rank order accepts a positive finite weight")
		}
	}
	for _, pin := range merge.Pinned {
		if !seen[pin.Index] || pin.Position < 0 || uint64(pin.Position) > 1<<53-1 {
			return multiInvalid("A pin needs a requested index, a document ID and a non-negative position")
		}
	}
	return nil
}

type multiAdmissionKey struct{}

type multiAdmission struct {
	owner   *Narsil
	pending atomic.Int32
}

func (a *multiAdmission) hold() bool {
	for {
		held := a.pending.Load()
		if held == 0 || held > MaxSearches {
			return false
		}
		if a.pending.CompareAndSwap(held, held+1) {
			return true
		}
	}
}

func (a *multiAdmission) release() {
	if a.pending.Add(-1) == 0 {
		a.owner.lifeMu.Lock()
		a.owner.multiActive--
		a.owner.lifeMu.Unlock()
	}
}

func (n *Narsil) MultiQuery(ctx context.Context, request MultiQuery) (MultiResult, error) {
	started := time.Now()
	leave, err := n.enter()
	if err != nil {
		return MultiResult{}, err
	}
	defer leave()
	n.lifeMu.Lock()
	if n.multiActive >= MaxActiveMultiQueries {
		n.lifeMu.Unlock()
		return MultiResult{}, narsilerr.New(CodeTooManyRequests, "All multi-search slots are in use", nil)
	}
	n.multiActive++
	n.lifeMu.Unlock()
	admission := &multiAdmission{owner: n}
	admission.pending.Store(1)
	defer admission.release()
	ctx = context.WithValue(ctx, multiAdmissionKey{}, admission)
	ctx, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(n.stopping, cancel)
	defer stop()
	defer cancel()
	if err := ctx.Err(); err != nil {
		return MultiResult{}, err
	}
	if len(request.Searches) > MaxSearches {
		return MultiResult{}, multiInvalid("Too many searches")
	}
	input := MaxMultiInputBytes
	if !model.MultiFits(request, &input) {
		return MultiResult{}, index.MultiWorkExceeded()
	}
	if err := validateMulti(request); err != nil {
		return MultiResult{}, err
	}
	if request.Mode != Merged {
		return n.independent(ctx, request.Searches)
	}
	result, err := n.mergeSearches(ctx, request)
	if err != nil {
		return MultiResult{}, queryTokensRefused(err)
	}
	remaining := MaxMultiResponseBytes
	if err := model.CheckMultiResponse(result, &remaining); err != nil {
		return MultiResult{}, err
	}
	if err := ctx.Err(); err != nil {
		return MultiResult{}, err
	}
	result.Elapsed = time.Since(started)
	return MultiResult{Merged: &result}, nil
}

func (n *Narsil) independent(ctx context.Context, searches []SearchTarget) (MultiResult, error) {
	budget := MaxMultiCandidates
	for _, target := range searches {
		if err := ctx.Err(); err != nil {
			return MultiResult{}, err
		}
		q := target.Query
		units := []int{cursor.ClampLimit(q.Limit), cursor.ClampOffset(q.Offset)}
		if q.Hybrid != nil {
			units = append(units, q.Hybrid.Depth.Or(0))
		}
		if q.Rerank != nil {
			units = append(units, q.Rerank.Window.Or(0))
		}
		for _, cost := range units {
			if cost > budget {
				return MultiResult{}, index.MultiWorkExceeded()
			}
			budget -= max(0, cost)
		}
	}
	results := make([]IndependentEntry, len(searches))
	remaining := MaxMultiResponseBytes
	for i, target := range searches {
		if err := ctx.Err(); err != nil {
			return MultiResult{}, err
		}
		result, err := n.Query(ctx, target.Index, target.Query)
		if ctx.Err() != nil {
			return MultiResult{}, ctx.Err()
		}
		entry := IndependentEntry{Index: target.Index}
		if err == nil {
			entry.Result = &result
		} else {
			failure, ok := narsilerr.As(err)
			if !ok {
				return MultiResult{}, err
			}
			switch failure.Code {
			case CodeTooManyRequests, CodeSearchResponseTooLarge, CodeSearchTotalOverflow, narsilerr.CodeSearchWorkCapExceeded:
				return MultiResult{}, err
			}
			entry.Error = failure
		}
		if err := model.CheckMultiResponse(entry, &remaining); err != nil {
			return MultiResult{}, err
		}
		results[i] = entry
	}
	return MultiResult{Results: results}, ctx.Err()
}
