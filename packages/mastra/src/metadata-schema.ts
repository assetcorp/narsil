import type { SchemaDefinition } from '@delali/narsil'
import { METADATA_FIELD, requireMetadataSchema, type VectorStoreTarget } from '@delali/narsil-vector-store-shared'
import { MEMORY_METADATA_KEYS, METADATA_INDEX_FIELD_TYPE } from './constants'
import { refusal } from './errors'

export interface MetadataDeclarations {
  readonly indexName: unknown
  readonly metadataSchema?: unknown
  readonly metadataIndexes?: unknown
}

export function storeMetadataSchemaOf(value: unknown): SchemaDefinition {
  const schema: SchemaDefinition = {}
  for (const key of MEMORY_METADATA_KEYS) schema[key] = METADATA_INDEX_FIELD_TYPE
  return { ...schema, ...requireMetadataSchema(value) }
}

export function metadataSchemaOf(params: MetadataDeclarations, storeSchema: SchemaDefinition): SchemaDefinition {
  const schema = { ...storeSchema, ...requireMetadataSchema(params.metadataSchema) }
  const indexed = params.metadataIndexes
  if (indexed === undefined) return schema
  if (!Array.isArray(indexed) || !indexed.every(key => typeof key === 'string' && key.length > 0)) {
    throw refusal('CREATE_INDEX', 'INVALID_METADATA_INDEXES', 'metadataIndexes has to be a list of metadata keys', {
      indexName: String(params.indexName),
    })
  }
  for (const key of indexed as string[]) {
    if (!Object.hasOwn(schema, key)) schema[key] = METADATA_INDEX_FIELD_TYPE
  }
  return schema
}

export async function undeclaredMetadataKeys(
  target: VectorStoreTarget,
  indexName: string,
  metadataSchema: SchemaDefinition,
): Promise<string[]> {
  const stats = await target.getStats(indexName)
  const declared = stats.schema[METADATA_FIELD]
  return Object.keys(metadataSchema).filter(
    key => typeof declared !== 'object' || declared === null || !Object.hasOwn(declared, key),
  )
}
