package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/model"

type QuerySuggestionsSetting = model.QuerySuggestionsSetting

type QuerySuggestionsSource = model.QuerySuggestionsSource

type RecordedQuery = model.RecordedQuery

type RecordQueryOutcome = model.RecordQueryOutcome

type RecordQueryResult = model.RecordQueryResult

const (
	RecordQueryRecorded    = model.RecordQueryRecorded
	RecordQueryRepeat      = model.RecordQueryRepeat
	RecordQueryInvalid     = model.RecordQueryInvalid
	RecordQueryBanned      = model.RecordQueryBanned
	RecordQueryPersonLimit = model.RecordQueryPersonLimit
	RecordQueryPhraseLimit = model.RecordQueryPhraseLimit
	RecordQueryPeopleLimit = model.RecordQueryPeopleLimit
	RecordQueryGroupLimit  = model.RecordQueryGroupLimit
	RecordQueryNoKey       = model.RecordQueryNoKey
)

type QuerySuggestionsBuildTrigger = model.QuerySuggestionsBuildTrigger

type QuerySuggestionsBuildPhase = model.QuerySuggestionsBuildPhase

const (
	BuildTriggerSchedule = model.BuildTriggerSchedule
	BuildTriggerMissed   = model.BuildTriggerMissed
	BuildTriggerCaller   = model.BuildTriggerCaller
	BuildRunning         = model.BuildRunning
	BuildStarted         = model.BuildStarted
	BuildCompleted       = model.BuildCompleted
	BuildFailed          = model.BuildFailed
	BuildSkipped         = model.BuildSkipped
)

type QuerySuggestionsBuild = model.QuerySuggestionsBuild

type QuerySuggestionsStatus = model.QuerySuggestionsStatus

type QuerySuggestionPreviewEntry = model.QuerySuggestionPreviewEntry

type QuerySuggestionsPreview = model.QuerySuggestionsPreview

type ManualQuerySuggestion = model.ManualQuerySuggestion

type QuerySuggestionsWarningReason = model.QuerySuggestionsWarningReason
