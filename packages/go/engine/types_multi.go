package engine

import (
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
)

type MultiSearchMode = model.MultiSearchMode
type Ranking = model.Ranking
type MultiQuery = model.MultiQuery
type SearchTarget = model.SearchTarget
type MergeOptions = model.MergeOptions
type IndexedPin = model.IndexedPin
type MultiResult = model.MultiResult
type IndependentEntry = model.IndependentEntry
type MergedResult = model.MergedResult
type IndexedGroup = model.IndexedGroup
type IndexedHit = model.IndexedHit

const (
	Independent                = model.Independent
	Merged                     = model.Merged
	Score                      = model.Score
	Rank                       = model.Rank
	MaxSearches                = model.MaxSearches
	MaxActiveMultiQueries      = model.MaxActiveMultiQueries
	MaxMultiCandidates         = model.MaxMultiCandidates
	MaxMultiInputBytes         = model.MaxMultiInputBytes
	MaxMultiResponseBytes      = model.MaxMultiResponseBytes
	MaxMultiMemoryBytes        = model.MaxMultiMemoryBytes
	CodeSearchResponseTooLarge = narsilerr.CodeSearchResponseTooLarge
	CodeSearchTotalOverflow    = narsilerr.CodeSearchTotalOverflow
	CodeTooManyRequests        = narsilerr.CodeTooManyRequests
	CodeMultiSearchNotReady    = narsilerr.CodeMultiSearchNotReady
)
