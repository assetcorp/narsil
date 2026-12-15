import type { AnyDocument } from '@delali/narsil'
import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import { JSON_BYTES_PER_DOCUMENT_ENVELOPE, MAX_JSON_BYTES_PER_VECTOR_ELEMENT, MAX_RECORDS_PER_WRITE } from './constants'
import type { IndexLayout } from './layout'

export type StoredVector = number[] | Float32Array

export interface VectorRecord {
  readonly id: string
  readonly vector: StoredVector
  readonly fields: Readonly<Record<string, unknown>>
  readonly bytes: number
}

const UTF8_ONE_BYTE_LIMIT = 0x80
const UTF8_TWO_BYTE_LIMIT = 0x800
const HIGH_SURROGATE_FIRST = 0xd800
const HIGH_SURROGATE_LAST = 0xdbff

function utf8Length(text: string): number {
  let bytes = 0
  for (let at = 0; at < text.length; at++) {
    const unit = text.charCodeAt(at)
    if (unit < UTF8_ONE_BYTE_LIMIT) bytes += 1
    else if (unit < UTF8_TWO_BYTE_LIMIT) bytes += 2
    else if (unit >= HIGH_SURROGATE_FIRST && unit <= HIGH_SURROGATE_LAST && at + 1 < text.length) {
      bytes += 4
      at++
    } else bytes += 3
  }
  return bytes
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function requireRecordCount(count: number, what: string): void {
  if (count <= MAX_RECORDS_PER_WRITE) return
  throw new NarsilError(
    ErrorCodes.CONFIG_INVALID,
    `One call writes at most ${MAX_RECORDS_PER_WRITE} ${what}, and this call carries ${count}, so split it into calls of ${MAX_RECORDS_PER_WRITE} or fewer`,
    { limit: MAX_RECORDS_PER_WRITE, received: count },
  )
}

export function requireVector(value: unknown, layout: IndexLayout, position: string): StoredVector {
  if (!Array.isArray(value) && !(value instanceof Float32Array) && !(value instanceof Float64Array)) {
    throw new NarsilError(ErrorCodes.DOC_VALIDATION_FAILED, `${position} is not an array of numbers`, { position })
  }
  if (value.length !== layout.dimension) {
    throw new NarsilError(
      ErrorCodes.VECTOR_DIMENSION_MISMATCH,
      `${position} holds ${value.length} numbers, while index "${layout.indexName}" stores vectors of ${layout.dimension}`,
      { position, expected: layout.dimension, received: value.length },
    )
  }
  for (let at = 0; at < value.length; at++) {
    const element: unknown = value[at]
    if (typeof element !== 'number' || !Number.isFinite(element)) {
      throw new NarsilError(
        ErrorCodes.DOC_VALIDATION_FAILED,
        `${position} holds ${String(element)} at element ${at}, which is not a finite number`,
        { position, element: at },
      )
    }
  }
  return value instanceof Float64Array ? Float32Array.from(value) : value
}

export function requireIds(ids: unknown, count: number): string[] {
  if (ids === undefined || ids === null) return Array.from({ length: count }, () => crypto.randomUUID())
  if (!Array.isArray(ids) || ids.length !== count) {
    throw new NarsilError(
      ErrorCodes.DOC_VALIDATION_FAILED,
      `The ids have to be a list of ${count} strings, one for each vector`,
      { expected: count, received: Array.isArray(ids) ? ids.length : typeof ids },
    )
  }
  const seen = new Set<string>()
  for (let at = 0; at < ids.length; at++) {
    const id: unknown = ids[at]
    if (typeof id !== 'string' || id.length === 0) {
      throw new NarsilError(ErrorCodes.DOC_VALIDATION_FAILED, `Id ${at} is not a non-empty string`, { position: at })
    }
    if (seen.has(id)) {
      throw new NarsilError(
        ErrorCodes.DOC_VALIDATION_FAILED,
        `Id "${id}" appears more than once in one write, so the write can't say which vector the index keeps`,
        { id },
      )
    }
    seen.add(id)
  }
  return ids as string[]
}

export function requireMetadata(value: unknown, position: string): Record<string, unknown> {
  if (value === undefined || value === null) return {}
  if (isPlainRecord(value)) return value
  throw new NarsilError(ErrorCodes.DOC_VALIDATION_FAILED, `${position} is not a plain object`, { position })
}

export function storedMetadata(value: unknown): Record<string, unknown> {
  return isPlainRecord(value) ? value : {}
}

export function vectorRecord(
  id: string,
  vector: StoredVector,
  fields: Readonly<Record<string, unknown>>,
): VectorRecord {
  let json: string
  try {
    json = JSON.stringify(fields)
  } catch (error) {
    throw new NarsilError(
      ErrorCodes.DOC_VALIDATION_FAILED,
      `The metadata of "${id}" can't be written as JSON: ${error instanceof Error ? error.message : String(error)}`,
      { id },
    )
  }
  const bytes =
    JSON_BYTES_PER_DOCUMENT_ENVELOPE +
    utf8Length(id) * 2 +
    utf8Length(json) +
    vector.length * MAX_JSON_BYTES_PER_VECTOR_ELEMENT
  return { id, vector, fields, bytes }
}

export function storedDocument(layout: IndexLayout, record: VectorRecord): AnyDocument {
  return { ...record.fields, id: record.id, [layout.vectorField]: record.vector }
}
