import type { SchemaDefinition } from '@delali/narsil'
import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import {
  describeConflicts,
  type IndexLayout,
  METADATA_FIELD,
  metadataSchemaConflicts,
  type VectorMetric,
  type VectorStoreTarget,
} from '@delali/narsil-vector-store-shared'
import { dimensionOfFirst } from './records'

export interface StoreSettings {
  readonly chosenMetric: VectorMetric | undefined
  readonly metadataSchema: SchemaDefinition
}

function dropAdvice(indexName: string): string {
  return `A refused first write can leave such an index behind. If no other store writes to it, drop it with dropIndex('${indexName}') on the engine or the client, and write again so that the store creates it with this store's settings`
}

export async function requireMatchingEmptyIndex(
  target: VectorStoreTarget,
  layout: IndexLayout,
  vectors: readonly unknown[],
  settings: StoreSettings,
): Promise<void> {
  if (layout.documentCount !== 0) return
  const { indexName } = layout
  const dimension = dimensionOfFirst(vectors)
  if (dimension !== layout.dimension) {
    throw new NarsilError(
      ErrorCodes.VECTOR_DIMENSION_MISMATCH,
      `Index "${indexName}" holds no document and stores vectors of ${layout.dimension} in ${layout.vectorField}, while this write carries vectors of ${dimension}. ${dropAdvice(indexName)}`,
      { indexName, field: layout.vectorField, expected: layout.dimension, received: dimension },
    )
  }
  if (settings.chosenMetric !== undefined && settings.chosenMetric !== layout.metric) {
    throw new NarsilError(
      ErrorCodes.CONFIG_INVALID,
      `Index "${indexName}" holds no document and compares vectors by ${layout.metric} in ${layout.vectorField}, while this store compares them by ${settings.chosenMetric}. ${dropAdvice(indexName)}`,
      { indexName, field: layout.vectorField, declared: layout.metric, wanted: settings.chosenMetric },
    )
  }
  const stats = await target.getStats(indexName)
  const conflicts = metadataSchemaConflicts(stats.schema[METADATA_FIELD], settings.metadataSchema)
  if (conflicts.length === 0) return
  throw new NarsilError(
    ErrorCodes.CONFIG_INVALID,
    `Index "${indexName}" holds no document, and ${describeConflicts(conflicts)}. ${dropAdvice(indexName)}`,
    { indexName, fields: conflicts.map(conflict => `${METADATA_FIELD}.${conflict.key}`) },
  )
}
