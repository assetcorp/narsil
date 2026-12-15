import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import {
  CONTENT_FIELD,
  type IndexLayout,
  METADATA_FIELD,
  requireDimension,
  requireMetadata,
  requireVector,
  type VectorRecord,
  vectorRecord,
} from '@delali/narsil-vector-store-shared'
import type { DocumentInterface } from '@langchain/core/documents'

export function idsOfDocuments(documents: readonly DocumentInterface[], given: unknown): unknown[] {
  if (given === undefined) return documents.map(document => document?.id ?? crypto.randomUUID())
  if (!Array.isArray(given) || given.length !== documents.length) {
    throw new NarsilError(ErrorCodes.DOC_VALIDATION_FAILED, 'Pass one id for each document')
  }
  return documents.map((document, at): unknown => document?.id ?? given[at] ?? crypto.randomUUID())
}

export function dimensionOfFirst(vectors: readonly unknown[]): number {
  const [first] = vectors
  if (Array.isArray(first) || first instanceof Float32Array || first instanceof Float64Array) {
    return requireDimension(first.length)
  }
  throw new NarsilError(ErrorCodes.DOC_VALIDATION_FAILED, 'Vector 0 is not an array of numbers', {
    position: 'Vector 0',
  })
}

export function documentRecords(
  layout: IndexLayout,
  vectors: readonly unknown[],
  documents: readonly DocumentInterface[],
  ids: readonly string[],
): VectorRecord[] {
  return documents.map((document, at) => {
    if (typeof document?.pageContent !== 'string') {
      throw new NarsilError(ErrorCodes.DOC_VALIDATION_FAILED, `Document ${at} has no pageContent text`)
    }
    return vectorRecord(ids[at], requireVector(vectors[at], layout, `Vector ${at}`), {
      [CONTENT_FIELD]: document.pageContent,
      [METADATA_FIELD]: requireMetadata(document.metadata, `The metadata of document ${at}`),
    })
  })
}
