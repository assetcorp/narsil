package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/model"

type EventName = model.EventName

const (
	EventWrite                   = model.EventWrite
	EventWorkerCrash             = model.EventWorkerCrash
	EventWorkerPromote           = model.EventWorkerPromote
	EventWorkerPromoteFailure    = model.EventWorkerPromoteFailure
	EventPartitionRebalance      = model.EventPartitionRebalance
	EventPartitionWatermark      = model.EventPartitionWatermark
	EventHeapPressure            = model.EventHeapPressure
	EventAnalysisRebuild         = model.EventAnalysisRebuild
	EventLayoutUpgrade           = model.EventLayoutUpgrade
	EventCheckpointHeld          = model.EventCheckpointHeld
	EventDurabilityError         = model.EventDurabilityError
	EventInvalidationError       = model.EventInvalidationError
	EventQuerySuggestionsBuild   = model.EventQuerySuggestionsBuild
	EventQuerySuggestionsWarning = model.EventQuerySuggestionsWarning
)

type Event = model.Event

type WriteEvent = model.WriteEvent

type WorkerCrashEvent = model.WorkerCrashEvent

type WorkerPromoteEvent = model.WorkerPromoteEvent

type WorkerPromoteFailureEvent = model.WorkerPromoteFailureEvent

type PartitionRebalanceEvent = model.PartitionRebalanceEvent

type PartitionWatermarkEvent = model.PartitionWatermarkEvent

type HeapPressureEvent = model.HeapPressureEvent

type ProgressStatus = model.ProgressStatus

const (
	ProgressStarted   = model.ProgressStarted
	ProgressCompleted = model.ProgressCompleted
	ProgressFailed    = model.ProgressFailed
)

type AnalysisRebuildEvent = model.AnalysisRebuildEvent

type EarlierLayout = model.EarlierLayout

const (
	EarlierLayoutManifest = model.EarlierLayoutManifest
	EarlierLayoutBundle   = model.EarlierLayoutBundle
)

type LayoutUpgradeEvent = model.LayoutUpgradeEvent

type CheckpointHeldEvent = model.CheckpointHeldEvent

type DurabilityErrorEvent = model.DurabilityErrorEvent

type InvalidationErrorEvent = model.InvalidationErrorEvent

type QuerySuggestionsBuildEvent = model.QuerySuggestionsBuildEvent

type QuerySuggestionsWarningEvent = model.QuerySuggestionsWarningEvent

type EventHandlers = model.EventHandlers
