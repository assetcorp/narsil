import {
  IDS_PER_REQUEST,
  JSON_BYTES_EXPECTED_PER_STORED_METADATA,
  JSON_BYTES_PER_DOCUMENT_ENVELOPE,
  JSON_BYTES_PER_REQUEST_ENVELOPE,
  JSON_BYTES_PER_VECTOR_ELEMENT,
} from './constants'
import { jsonBytesOf, type VectorRecord } from './records'

function chunkWithin<T>(items: readonly T[], maxCount: number, maxBytes: number, bytesOf: (item: T) => number): T[][] {
  const chunks: T[][] = []
  let current: T[] = []
  let currentBytes = JSON_BYTES_PER_REQUEST_ENVELOPE
  for (const item of items) {
    const bytes = bytesOf(item)
    const full = current.length >= maxCount || currentBytes + bytes > maxBytes
    if (full && current.length > 0) {
      chunks.push(current)
      current = []
      currentBytes = JSON_BYTES_PER_REQUEST_ENVELOPE
    }
    current.push(item)
    currentBytes += bytes
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

function listedIdBytes(id: string): number {
  return jsonBytesOf(id) + 1
}

export function chunkIds(ids: readonly string[], maxRequestBytes: number): string[][] {
  return chunkWithin(ids, IDS_PER_REQUEST, maxRequestBytes, listedIdBytes)
}

export function chunkRecords(records: readonly VectorRecord[], maxRequestBytes: number): VectorRecord[][] {
  return chunkWithin(records, IDS_PER_REQUEST, maxRequestBytes, record => record.bytes)
}

export function chunkIdsForVectors(ids: readonly string[], dimension: number, maxRequestBytes: number): string[][] {
  const bytesPerDocument =
    JSON_BYTES_PER_DOCUMENT_ENVELOPE +
    JSON_BYTES_EXPECTED_PER_STORED_METADATA +
    dimension * JSON_BYTES_PER_VECTOR_ELEMENT
  const perRequest = Math.max(1, Math.min(IDS_PER_REQUEST, Math.floor(maxRequestBytes / bytesPerDocument)))
  return chunkWithin(ids, perRequest, maxRequestBytes, listedIdBytes)
}
