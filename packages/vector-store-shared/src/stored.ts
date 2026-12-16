import type { AnyDocument } from '@delali/narsil'
import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import { chunkIdsForVectors } from './chunks'
import type { IndexLayout } from './layout'
import { type StoredVector, type VectorRecord, vectorRecord } from './records'
import type { VectorStoreTarget } from './target'

function storedVectorOf(layout: IndexLayout, id: string, value: unknown): StoredVector {
  if (Array.isArray(value) || value instanceof Float32Array) return Float32Array.from(value as ArrayLike<number>)
  throw new NarsilError(
    ErrorCodes.DOC_VALIDATION_FAILED,
    `Document "${id}" in index "${layout.indexName}" holds no vector in field "${layout.vectorField}"`,
    { id, indexName: layout.indexName },
  )
}

export function recordOfStored(layout: IndexLayout, id: string, document: AnyDocument): VectorRecord {
  const fields: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(document)) {
    if (key !== 'id' && key !== layout.vectorField) fields[key] = value
  }
  return vectorRecord(id, storedVectorOf(layout, id, document[layout.vectorField]), fields)
}

export async function readStoredRecords(
  target: VectorStoreTarget,
  layout: IndexLayout,
  ids: readonly string[],
  maxRequestBytes: number,
): Promise<Map<string, VectorRecord>> {
  const stored = new Map<string, VectorRecord>()
  for (const chunk of chunkIdsForVectors(ids, layout.dimension, maxRequestBytes)) {
    const found = await target.getMultiple(layout.indexName, chunk, { document: { vectors: true } })
    for (const [id, document] of found) stored.set(id, recordOfStored(layout, id, document))
  }
  return stored
}
