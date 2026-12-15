import { ErrorCodes, NarsilError } from '../errors'
import type { EmbeddingAdapter } from '../types/adapters'
import type { EmbeddingFieldConfig, SchemaDefinition } from '../types/schema'
import { flattenSchema, isSingleStringFieldType } from './validator'
import { vectorDimensionOf } from './validator/shared'

function invalidEmbedding(message: string, details?: Record<string, unknown>): never {
  throw new NarsilError(ErrorCodes.EMBEDDING_CONFIG_INVALID, message, details)
}

function positiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0
}

export function validateEmbeddingConfig(
  embeddingConfig: EmbeddingFieldConfig,
  schema: SchemaDefinition,
  adapter: EmbeddingAdapter | null,
  required = false,
): void {
  const { fields, dimensions: requested } = embeddingConfig
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).length === 0) {
    invalidEmbedding('Embedding config must define at least one field mapping')
  }

  if (required && !adapter) {
    invalidEmbedding('Embedding config requires an adapter (set on the index or the instance)')
  }
  if (requested !== undefined && !positiveInteger(requested)) {
    invalidEmbedding('Embedding dimensions must be a positive integer')
  }
  let dimensions = requested
  if (adapter) {
    const { dimensions: maximum, minDimensions: minimum = maximum } = validateAdapterDimensions(adapter)
    if (requested !== undefined && (requested < minimum || requested > maximum)) {
      throw new NarsilError(
        ErrorCodes.EMBEDDING_DIMENSION_MISMATCH,
        `Embedding length ${requested} is outside ${minimum} to ${maximum}`,
        { minimum, maximum, requested },
      )
    }
    dimensions ??= maximum
  }
  const flatFields = flattenSchema(schema)

  for (const [targetField, sourceFields] of Object.entries(fields)) {
    const targetType = flatFields[targetField]
    const schemaDimension = targetType === undefined ? null : vectorDimensionOf(targetType)
    if (schemaDimension === null) {
      invalidEmbedding(`The schema must define "${targetField}" as a vector field`, {
        field: targetField,
        type: targetType,
      })
    }

    dimensions ??= schemaDimension
    if (schemaDimension !== dimensions) {
      throw new NarsilError(
        ErrorCodes.EMBEDDING_DIMENSION_MISMATCH,
        `Field "${targetField}" expects ${schemaDimension} dimensions but the index uses ${dimensions}`,
        { field: targetField, expected: schemaDimension, actual: dimensions },
      )
    }

    const sources = Array.isArray(sourceFields) ? sourceFields : [sourceFields]
    if (sources.length === 0) {
      invalidEmbedding(`"${targetField}" needs a source field`, {
        field: targetField,
      })
    }
    for (const source of sources) {
      const sourceType = typeof source === 'string' ? flatFields[source] : undefined
      if (sourceType === undefined || !isSingleStringFieldType(sourceType)) {
        invalidEmbedding(`"${targetField}" needs a string source field`, {
          field: source,
          type: sourceType,
          targetField,
        })
      }
    }
  }
}

export function validateAdapterDimensions(adapter: EmbeddingAdapter) {
  if (typeof adapter?.embed !== 'function') {
    invalidEmbedding('Adapters must provide embed()')
  }
  const { dimensions, minDimensions } = adapter
  if (!positiveInteger(dimensions) || dimensions > 0xffffffff) {
    invalidEmbedding('Adapter dimensions must be a positive uint32')
  }
  if (minDimensions !== undefined && (!positiveInteger(minDimensions) || minDimensions > dimensions)) {
    invalidEmbedding('Invalid adapter minDimensions')
  }
  return { dimensions, minDimensions }
}

export function validateRegisteredAdapter(name: string, adapter: EmbeddingAdapter) {
  if (typeof name !== 'string' || name.trim().length === 0) {
    invalidEmbedding('Embedding adapter names must be non-empty strings')
  }
  return validateAdapterDimensions(adapter)
}

export function validateRequiredFieldsInSchema(required: string[], schema: SchemaDefinition): void {
  const flatFields = flattenSchema(schema)

  for (const field of required) {
    if (flatFields[field] === undefined) {
      invalidEmbedding(`Required field "${field}" does not exist in the schema`, { field })
    }
  }
}
