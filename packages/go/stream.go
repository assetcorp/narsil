package narsil

import (
	"context"
	"errors"
	"io"
	"net/http"
	"sync"
	"time"
)

type ResponseStream struct {
	Status int
	Header http.Header

	body      io.ReadCloser
	release   func()
	ctx       context.Context
	tryCtx    context.Context
	url       string
	timeout   time.Duration
	closeOnce sync.Once
	closeErr  error
}

func (s *ResponseStream) Read(buffer []byte) (int, error) {
	count, err := s.body.Read(buffer)
	if err == nil || errors.Is(err, io.EOF) {
		return count, err
	}
	return count, translateFailure(s.ctx, s.tryCtx, err, s.url, s.timeout).failure
}

func (s *ResponseStream) Close() error {
	s.closeOnce.Do(func() {
		s.closeErr = s.body.Close()
		if s.release != nil {
			s.release()
		}
	})
	return s.closeErr
}
