package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"

type Error = narsilerr.Error

func ErrorCode(err error) string {
	return narsilerr.CodeOf(err)
}

func AsError(err error) (*Error, bool) {
	return narsilerr.As(err)
}
