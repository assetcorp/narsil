package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/model"

type Config = model.Config

type WorkerConfig = model.WorkerConfig

type MainCopyQueries = model.MainCopyQueries

const (
	MainCopyQueriesLone = model.MainCopyQueriesLone
	MainCopyQueriesNone = model.MainCopyQueriesNone
)

type DurabilityConfig = model.DurabilityConfig

type DurabilityTier = model.DurabilityTier

const (
	DurabilityWAL      = model.DurabilityWAL
	DurabilitySnapshot = model.DurabilitySnapshot
)

type DurabilityMode = model.DurabilityMode

const (
	DurabilitySync  = model.DurabilitySync
	DurabilityAsync = model.DurabilityAsync
)

type AnalysisConfig = model.AnalysisConfig

type AnalysisRebuildMode = model.AnalysisRebuildMode

const (
	AnalysisRebuildAuto   = model.AnalysisRebuildAuto
	AnalysisRebuildManual = model.AnalysisRebuildManual
)

type StaleAnalysis = model.StaleAnalysis

type IndexLifecycleConfig = model.IndexLifecycleConfig

type MemoryConfig = model.MemoryConfig

type QuerySuggestionsConfig = model.QuerySuggestionsConfig

type InsertContext = model.InsertContext

type RemoveContext = model.RemoveContext

type UpdateContext = model.UpdateContext

type SearchContext = model.SearchContext

type IndexContext = model.IndexContext

type PartitionContext = model.PartitionContext

type WorkerContext = model.WorkerContext

type Plugin = model.Plugin
