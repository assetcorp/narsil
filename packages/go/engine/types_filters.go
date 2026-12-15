package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/model"

type FilterValue = model.FilterValue

func NumberValue(number float64) FilterValue {
	return model.NumberValue(number)
}

func TextValue(text string) FilterValue {
	return model.TextValue(text)
}

func BooleanValue(boolean bool) FilterValue {
	return model.BooleanValue(boolean)
}

type RangeBound = model.RangeBound

func NumberBound(number float64) RangeBound {
	return model.NumberBound(number)
}

func TextBound(text string) RangeBound {
	return model.TextBound(text)
}

type RangeInterval = model.RangeInterval

type NumberInterval = model.NumberInterval

type SizeFilter = model.SizeFilter

type PatternTolerance = model.PatternTolerance

func ToleranceEdits(edits int) PatternTolerance {
	return model.ToleranceEdits(edits)
}

func ToleranceAuto() PatternTolerance {
	return model.ToleranceAuto()
}

type DistanceUnit = model.DistanceUnit

const (
	DistanceKilometres = model.DistanceKilometres
	DistanceMiles      = model.DistanceMiles
	DistanceMetres     = model.DistanceMetres
)

type GeoPoint = model.GeoPoint

type GeoRadius = model.GeoRadius

type GeoPolygon = model.GeoPolygon

type FieldFilter = model.FieldFilter

type FilterExpression = model.FilterExpression
