package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/model"

type Optional[T any] = model.Optional[T]

func Some[T any](value T) Optional[T] {
	return model.Some(value)
}

type FieldType = model.FieldType

type TextFieldOption = model.TextFieldOption

type SchemaEntry = model.SchemaEntry

type Schema = model.Schema

const (
	FieldString       = model.FieldString
	FieldStringList   = model.FieldStringList
	FieldVerbatim     = model.FieldVerbatim
	FieldVerbatimList = model.FieldVerbatimList
	FieldNumber       = model.FieldNumber
	FieldNumberList   = model.FieldNumberList
	FieldBoolean      = model.FieldBoolean
	FieldBooleanList  = model.FieldBooleanList
	FieldEnum         = model.FieldEnum
	FieldEnumList     = model.FieldEnumList
	FieldGeopoint     = model.FieldGeopoint
)

const (
	TextFieldSortable = model.TextFieldSortable
	TextFieldPattern  = model.TextFieldPattern
	TextFieldPartial  = model.TextFieldPartial
)

func VectorFieldType(dimension int) FieldType {
	return model.VectorFieldType(dimension)
}

type ScoringMode = model.ScoringMode

const (
	ScoringLocal     = model.ScoringLocal
	ScoringDFS       = model.ScoringDFS
	ScoringBroadcast = model.ScoringBroadcast
)

type TextStorage = model.TextStorage

const (
	TextStorageMemory = model.TextStorageMemory
	TextStorageDisk   = model.TextStorageDisk
)

type VectorQuantizationMode = model.VectorQuantizationMode

const (
	QuantizationOSQ8 = model.QuantizationOSQ8
	QuantizationOSQ4 = model.QuantizationOSQ4
	QuantizationOSQ2 = model.QuantizationOSQ2
	QuantizationOSQ1 = model.QuantizationOSQ1
	QuantizationNone = model.QuantizationNone
)

type VectorStorageMode = model.VectorStorageMode

const (
	VectorStorageMemory = model.VectorStorageMemory
	VectorStorageDisk   = model.VectorStorageDisk
)

type VectorMetric = model.VectorMetric

const (
	MetricCosine     = model.MetricCosine
	MetricDotProduct = model.MetricDotProduct
	MetricEuclidean  = model.MetricEuclidean
)

type HNSWConfig = model.HNSWConfig

type VectorIndexConfig = model.VectorIndexConfig

type PartitionConfig = model.PartitionConfig

type BM25FieldParams = model.BM25FieldParams

type BM25Params = model.BM25Params

type EmbeddingAdapterRef = model.EmbeddingAdapterRef

func UseEmbeddingAdapter(adapter EmbeddingAdapter) EmbeddingAdapterRef {
	return model.EmbeddingAdapterInstance(adapter)
}

func NamedEmbeddingAdapter(name string) EmbeddingAdapterRef {
	return model.RegisteredEmbeddingAdapter(name)
}

type EmbeddingSource = model.EmbeddingSource

func EmbedField(field string) EmbeddingSource {
	return model.EmbeddingSourceField(field)
}

func EmbedFields(fields ...string) EmbeddingSource {
	return model.EmbeddingSourceFields(fields...)
}

type EmbeddingFieldConfig = model.EmbeddingFieldConfig

type IndexConfig = model.IndexConfig
