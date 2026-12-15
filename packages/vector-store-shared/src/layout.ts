import type { IndexStats, SchemaDefinition } from '@delali/narsil'
import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import { METADATA_FIELD, VECTOR_FIELD_PREFIX } from './constants'
import type { NarsilMetricName, VectorIndexDefinition } from './target'

export type VectorMetric = 'cosine' | 'euclidean' | 'dotproduct'

export const VECTOR_METRICS: readonly VectorMetric[] = ['cosine', 'euclidean', 'dotproduct']

const NARSIL_METRIC_BY_METRIC: Readonly<Record<VectorMetric, NarsilMetricName>> = {
  cosine: 'cosine',
  euclidean: 'euclidean',
  dotproduct: 'dotProduct',
}

const VECTOR_TYPE_PATTERN = /^vector\[([1-9][0-9]*)\]$/

export interface IndexLayout {
  readonly indexName: string
  readonly vectorField: string
  readonly dimension: number
  readonly metric: VectorMetric
  readonly narsilMetric: NarsilMetricName
  readonly documentCount: number
}

function isVectorMetric(value: unknown): value is VectorMetric {
  return typeof value === 'string' && (VECTOR_METRICS as readonly string[]).includes(value)
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function requireMetric(value: unknown): VectorMetric {
  if (value === undefined) return 'cosine'
  if (isVectorMetric(value)) return value
  throw new NarsilError(
    ErrorCodes.CONFIG_INVALID,
    `The metric ${JSON.stringify(value)} is none of ${VECTOR_METRICS.join(', ')}`,
    { metric: String(value) },
  )
}

export function requireDimension(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value
  throw new NarsilError(
    ErrorCodes.CONFIG_INVALID,
    `The dimension ${JSON.stringify(value)} is not a whole number above 0, so it can't size a vector field`,
    { dimension: String(value) },
  )
}

export function requireIndexName(value: unknown): string {
  if (typeof value === 'string' && value.length > 0) return value
  throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'An index name has to be a non-empty string', {
    indexName: String(value),
  })
}

export function vectorFieldFor(metric: VectorMetric): string {
  return `${VECTOR_FIELD_PREFIX}${metric}`
}

export function narsilMetricOf(metric: VectorMetric): NarsilMetricName {
  return NARSIL_METRIC_BY_METRIC[metric]
}

export function requireMetadataSchema(value: unknown): SchemaDefinition {
  if (value === undefined) return {}
  if (isPlainRecord(value)) return value as SchemaDefinition
  throw new NarsilError(
    ErrorCodes.CONFIG_INVALID,
    'The metadata schema has to be a plain object that maps each metadata key to a Narsil field type',
  )
}

export function vectorIndexDefinition(
  dimension: number,
  metric: VectorMetric,
  metadataSchema: SchemaDefinition,
): VectorIndexDefinition {
  const schema: SchemaDefinition = { [vectorFieldFor(metric)]: `vector[${dimension}]` }
  if (Object.keys(metadataSchema).length > 0) schema[METADATA_FIELD] = metadataSchema
  return { schema, vectorPromotion: { hnswConfig: { metric: narsilMetricOf(metric) } } }
}

export function layoutFromStats(indexName: string, stats: IndexStats): IndexLayout {
  const found: Array<{ field: string; metric: VectorMetric; dimension: number }> = []
  for (const [field, type] of Object.entries(stats.schema)) {
    if (!field.startsWith(VECTOR_FIELD_PREFIX) || typeof type !== 'string') continue
    const metric = field.slice(VECTOR_FIELD_PREFIX.length)
    const match = VECTOR_TYPE_PATTERN.exec(type)
    if (!isVectorMetric(metric) || match === null) continue
    found.push({ field, metric, dimension: Number(match[1]) })
  }
  const [only] = found
  if (found.length !== 1 || only === undefined) {
    throw new NarsilError(
      ErrorCodes.CONFIG_INVALID,
      `Index "${indexName}" holds ${found.length === 0 ? 'no vector field' : 'more than one vector field'} named ${VECTOR_FIELD_PREFIX} followed by a metric, so a vector store didn't create it`,
      { indexName },
    )
  }
  return {
    indexName,
    vectorField: only.field,
    dimension: only.dimension,
    metric: only.metric,
    narsilMetric: narsilMetricOf(only.metric),
    documentCount: stats.documentCount,
  }
}

export function sameLayout(left: IndexLayout, right: IndexLayout): boolean {
  return left.vectorField === right.vectorField && left.dimension === right.dimension
}
