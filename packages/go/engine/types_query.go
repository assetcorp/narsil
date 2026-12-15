package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/model"

type SearchMode = model.SearchMode

const (
	SearchFulltext = model.SearchFulltext
	SearchVector   = model.SearchVector
	SearchHybrid   = model.SearchHybrid
)

type TermMatch = model.TermMatch

func MatchAllTerms() TermMatch {
	return model.MatchAllTerms()
}

func MatchAnyTerm() TermMatch {
	return model.MatchAnyTerm()
}

func MatchTermCount(count float64) TermMatch {
	return model.MatchTermCount(count)
}

type SortDirection = model.SortDirection

const (
	SortAscending  = model.SortAscending
	SortDescending = model.SortDescending
)

type SortMode = model.SortMode

const (
	SortByMinimum = model.SortByMinimum
	SortByMaximum = model.SortByMaximum
	SortByMean    = model.SortByMean
	SortByMedian  = model.SortByMedian
)

type SortField = model.SortField

type DocumentProjection = model.DocumentProjection

func ReturnVectors(returned bool) DocumentProjection {
	return DocumentProjection{}.WithVectors(returned)
}

func NoDocumentFields() DocumentProjection {
	return model.NoDocumentFields()
}

func IncludeFields(fields ...string) DocumentProjection {
	return model.IncludeFields(fields...)
}

func ExcludeFields(fields ...string) DocumentProjection {
	return model.ExcludeFields(fields...)
}

type FacetRange = model.FacetRange

type FacetFieldConfig = model.FacetFieldConfig

type FacetConfig = model.FacetConfig

type GroupReducer = model.GroupReducer

type GroupConfig = model.GroupConfig

type HighlightConfig = model.HighlightConfig

type PinnedDocument = model.PinnedDocument

type VectorQueryConfig = model.VectorQueryConfig

type HybridStrategy = model.HybridStrategy

const (
	HybridRRF    = model.HybridRRF
	HybridLinear = model.HybridLinear
)

type HybridConfig = model.HybridConfig

type RerankConfig = model.RerankConfig

type QueryParams = model.QueryParams

type SuggestParams = model.SuggestParams

type ListParams = model.ListParams
