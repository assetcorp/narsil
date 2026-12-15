package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/model"

type Document = model.Document

func NewDocument() *Document {
	return model.NewDocument()
}

func DocumentFromMap(record map[string]any) *Document {
	return model.DocumentFromMap(record)
}
