package model

import "github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"

type MultiSearchMode string
type Ranking string

const (
	Independent MultiSearchMode = "independent"
	Merged      MultiSearchMode = "merged"
	Score       Ranking         = "score"
	Rank        Ranking         = "rank"
)

type MultiQuery struct {
	Mode     MultiSearchMode
	Searches []SearchTarget
	Merge    *MergeOptions
}

type SearchTarget struct {
	Index    string
	Query    QueryParams
	FieldMap map[string]string
	Weight   Optional[float64]
}

type IndexedPin struct {
	Index    string
	DocID    string
	Position int
}

type MergeOptions struct {
	Ranking       Ranking
	K             Optional[int]
	Sort          []SortField
	Facets        FacetConfig
	Group         *GroupConfig
	Hybrid        *HybridConfig
	Rerank        *RerankConfig
	IncludeScores bool
	Limit         Optional[int]
	Offset        int
	SearchAfter   Optional[string]
	Pinned        []IndexedPin
}

type IndexedHit struct {
	Index string
	Hit
}

type IndexedGroup = ResultGroup[IndexedHit]
type MergedResult = SearchResult[IndexedHit]

type IndependentEntry struct {
	Index  string
	Result *QueryResult
	Error  *narsilerr.Error
}

type MultiResult struct {
	Results []IndependentEntry
	Merged  *MergedResult
}

const (
	MaxSearches           = 32
	MaxActiveMultiQueries = 8
	MaxMultiCandidates    = 100_000
	MaxMultiInputBytes    = 8 << 20
	MaxMultiResponseBytes = 16 << 20
	MaxMultiMemoryBytes   = 256 << 20
	MaxMultiDepth         = 64
)
