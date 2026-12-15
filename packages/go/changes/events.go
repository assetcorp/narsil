package changes

import narsil "github.com/assetcorp/narsil/packages/go"

type Position struct {
	PartitionID uint32
	SeqNo       uint64
}

type ChangeType string

const (
	ChangePut    ChangeType = "put"
	ChangeInsert ChangeType = "insert"
	ChangeUpdate ChangeType = "update"
	ChangeRemove ChangeType = "remove"
)

type Change struct {
	SeqNo            uint64
	Type             ChangeType
	DocumentID       string
	Document         narsil.AnyDocument
	PreviousDocument narsil.AnyDocument
}

type Event interface {
	changeFeedEvent()
}

type Subscribed struct {
	Epoch            string
	PartitionCount   uint32
	Positions        []Position
	Heads            []Position
	BytesBehind      uint64
	WindowBytes      uint64
	PreviousDocument bool
	VectorFields     []string
}

type Batch struct {
	PartitionID  uint32
	Changes      []Change
	ScannedSeqNo uint64
}

type Resync struct {
	Reason string
}

func (*Subscribed) changeFeedEvent() {}
func (*Batch) changeFeedEvent()      {}
func (*Resync) changeFeedEvent()     {}
