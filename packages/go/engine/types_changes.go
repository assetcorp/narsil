package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/model"

type ChangesSetting = model.ChangesSetting

type ChangesStatus = model.ChangesStatus

type ChangePosition = model.ChangePosition

type ChangesRequest = model.ChangesRequest

type ChangeType = model.ChangeType

const (
	ChangePut    = model.ChangePut
	ChangeInsert = model.ChangeInsert
	ChangeUpdate = model.ChangeUpdate
	ChangeRemove = model.ChangeRemove
)

type Change = model.Change

type ChangesSubscribed = model.ChangesSubscribed

type ChangeGroup = model.ChangeGroup

type ResyncReason = model.ResyncReason

const (
	ResyncEpoch   = model.ResyncEpoch
	ResyncHistory = model.ResyncHistory
	ResyncAhead   = model.ResyncAhead
)

type ChangesResync = model.ChangesResync

type ChangesEvent = model.ChangesEvent
