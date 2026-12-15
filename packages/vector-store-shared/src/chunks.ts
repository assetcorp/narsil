import {
  IDS_PER_REQUEST,
  JSON_BYTES_EXPECTED_PER_STORED_METADATA,
  JSON_BYTES_PER_DOCUMENT_ENVELOPE,
  JSON_BYTES_PER_VECTOR_ELEMENT,
} from './constants'
import type { VectorRecord } from './records'

function slices<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let from = 0; from < items.length; from += size) chunks.push(items.slice(from, from + size))
  return chunks
}

export function chunkIds(ids: readonly string[]): string[][] {
  return slices(ids, IDS_PER_REQUEST)
}

export function chunkRecords(records: readonly VectorRecord[], maxRequestBytes: number): VectorRecord[][] {
  const chunks: VectorRecord[][] = []
  let current: VectorRecord[] = []
  let currentBytes = 0
  for (const record of records) {
    const full = current.length >= IDS_PER_REQUEST || currentBytes + record.bytes > maxRequestBytes
    if (full && current.length > 0) {
      chunks.push(current)
      current = []
      currentBytes = 0
    }
    current.push(record)
    currentBytes += record.bytes
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

export function chunkIdsForVectors(ids: readonly string[], dimension: number, maxRequestBytes: number): string[][] {
  const bytesPerDocument =
    JSON_BYTES_PER_DOCUMENT_ENVELOPE +
    JSON_BYTES_EXPECTED_PER_STORED_METADATA +
    dimension * JSON_BYTES_PER_VECTOR_ELEMENT
  return slices(ids, Math.max(1, Math.min(IDS_PER_REQUEST, Math.floor(maxRequestBytes / bytesPerDocument))))
}
