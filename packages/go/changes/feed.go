package changes

import (
	"errors"
	"io"
	"iter"

	narsil "github.com/assetcorp/narsil/packages/go"
	"github.com/coder/websocket"
)

func (s *Subscription) Next() (Event, error) {
	s.reading.Lock()
	defer s.reading.Unlock()
	if done, err := s.outcome(); done {
		return nil, err
	}
	kind, data, err := s.conn.Read(s.ctx)
	if err != nil {
		if s.closing.Load() {
			return nil, s.finish(nil)
		}
		return nil, s.finish(s.redact.failure(s.ctx, s.url, err))
	}
	if kind != websocket.MessageBinary {
		return nil, s.finish(narsil.NewError(narsil.CodeClientInvalidResponse, "The change feed sent a text frame", nil, nil))
	}
	raw, err := decodeMessage(data)
	if err != nil {
		return nil, s.finish(narsil.NewError(narsil.CodeClientInvalidResponse,
			"The change feed sent a message that is not MessagePack: "+err.Error(), nil, nil))
	}
	event, err := s.accept(raw)
	if err != nil {
		return nil, s.finish(err)
	}
	if _, resync := event.(*Resync); resync {
		_ = s.finish(nil)
	}
	return event, nil
}

func (s *Subscription) accept(raw any) (Event, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.state != nil {
		return laterEventOf(raw, s.state)
	}
	if isResync(raw) {
		return resyncOf(raw.(map[string]any))
	}
	subscribed, state, err := subscribedOf(raw)
	if err != nil {
		return nil, err
	}
	s.state = state
	s.saved = make([]uint64, state.partitionCount)
	copy(s.saved, state.scanned)
	return subscribed, nil
}

func (s *Subscription) outcome() (bool, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if !s.ended {
		return false, nil
	}
	if s.failure != nil {
		return true, s.failure
	}
	return true, io.EOF
}

func (s *Subscription) finish(failure error) error {
	s.mutex.Lock()
	if !s.ended {
		s.ended = true
		s.failure = failure
	}
	outcome := s.failure
	s.mutex.Unlock()
	s.stopCancel()
	_ = s.conn.CloseNow()
	if outcome == nil {
		return io.EOF
	}
	return outcome
}

func (s *Subscription) All() iter.Seq2[Event, error] {
	return func(yield func(Event, error) bool) {
		defer s.Close()
		for {
			event, err := s.Next()
			if errors.Is(err, io.EOF) || !yield(event, err) || err != nil {
				return
			}
		}
	}
}

func (s *Subscription) Ack(positions []Position) error {
	message, err := s.ackMessage(positions)
	if message == nil || err != nil {
		return err
	}
	if err := s.conn.Write(s.ctx, websocket.MessageBinary, message); err != nil {
		if s.closing.Load() {
			return nil
		}
		return s.redact.failure(s.ctx, s.url, err)
	}
	return nil
}

func (s *Subscription) ackMessage(positions []Position) ([]byte, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.state == nil {
		return nil, nil
	}
	for _, position := range positions {
		if position.PartitionID >= s.state.partitionCount {
			return nil, narsil.NewError(codeChangesInvalidPositions, "The index has no such partition",
				map[string]any{"partitionId": position.PartitionID, "partitionCount": s.state.partitionCount}, nil)
		}
		if position.SeqNo > s.state.scanned[position.PartitionID] {
			return nil, narsil.NewError(codeChangesInvalidPositions, "The position lies above what the feed returned",
				map[string]any{"partitionId": position.PartitionID, "seqNo": position.SeqNo}, nil)
		}
	}
	if s.ended {
		return nil, nil
	}
	for _, position := range positions {
		s.saved[position.PartitionID] = max(s.saved[position.PartitionID], position.SeqNo)
	}
	every := make([]Position, len(s.saved))
	for partitionID, seqNo := range s.saved {
		every[partitionID] = Position{PartitionID: uint32(partitionID), SeqNo: seqNo}
	}
	return boundedMessage(map[string]any{"type": "ack", "positions": positionList(every)})
}

func (s *Subscription) Close() error {
	if !s.closing.CompareAndSwap(false, true) {
		return nil
	}
	s.stopCancel()
	_ = s.conn.Close(websocket.StatusNormalClosure, closeReasonSubscriber)
	s.mutex.Lock()
	s.ended = true
	s.mutex.Unlock()
	return nil
}
