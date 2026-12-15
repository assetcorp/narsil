import { EMBEDDING_CONCURRENCY, ErrorCodes, NarsilError } from '#platform/embed-host'

export { bindEmbedHost } from '#platform/embed-host'
export { embedQueryWithAdapterOf, resolveVectorText } from './resolve-vector-text'

import type { EmbeddingAdapter } from '../types/adapters'
import type { EmbeddingFieldConfig } from '../types/schema'
import { embeddingPrefix, validateVector } from './embedding-vector'

export interface BatchEmbedResult {
  embedded: Map<number, Set<string>>
  failed: Map<number, NarsilError>
  callFailures: Map<number, NarsilError>
}

export function assertDocumentCarriesMappedVectors(
  document: Record<string, unknown>,
  embeddingConfig: EmbeddingFieldConfig,
  adapterName: string | null,
): void {
  for (const targetField of Object.keys(embeddingConfig.fields)) {
    const existing = resolveFieldValue(document, targetField)
    if (existing === undefined || existing === null) {
      throw new NarsilError(
        ErrorCodes.EMBEDDING_CONFIG_INVALID,
        adapterName
          ? `The index embeds "${targetField}" via adapter "${adapterName}", which is not registered on this engine. Register the adapter or supply the vector on the document.`
          : `The index embeds "${targetField}" automatically but no embedding adapter is bound. Bind an adapter or supply the vector on the document.`,
        adapterName ? { field: targetField, adapter: adapterName } : { field: targetField },
      )
    }
  }
}

function resolveFieldValue(document: Record<string, unknown>, path: string): unknown {
  if (!path.includes('.')) return document[path]
  const segments = path.split('.')
  let current: unknown = document
  for (const segment of segments) {
    if (current === null || current === undefined || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function setFieldValue(document: Record<string, unknown>, path: string, value: unknown): void {
  if (!path.includes('.')) {
    document[path] = value
    return
  }
  const segments = path.split('.')
  let current: Record<string, unknown> = document
  for (let i = 0; i < segments.length - 1; i++) {
    let next = current[segments[i]]
    if (next === null || next === undefined || typeof next !== 'object') {
      next = {}
      current[segments[i]] = next
    }
    current = next as Record<string, unknown>
  }
  current[segments[segments.length - 1]] = value
}

function deleteFieldValue(document: Record<string, unknown>, path: string): void {
  if (!path.includes('.')) {
    delete document[path]
    return
  }
  const segments = path.split('.')
  let current: Record<string, unknown> = document
  for (let i = 0; i < segments.length - 1; i++) {
    const next = current[segments[i]]
    if (next === null || next === undefined || typeof next !== 'object') return
    current = next as Record<string, unknown>
  }
  delete current[segments[segments.length - 1]]
}

function collectSourceText(
  document: Record<string, unknown>,
  sourceFields: string | string[],
  targetField: string,
  documentIndex?: number,
): string {
  const sources = Array.isArray(sourceFields) ? sourceFields : [sourceFields]
  const parts: string[] = []

  for (const source of sources) {
    const value = resolveFieldValue(document, source)
    if (value === undefined || value === null || value === '') continue
    if (typeof value !== 'string') {
      throw new NarsilError(
        ErrorCodes.DOC_VALIDATION_FAILED,
        `Embedding source field "${source}" must be a string, got ${typeof value}`,
        { field: source, targetField },
      )
    }
    parts.push(value)
  }

  if (parts.length === 0) {
    const details: Record<string, unknown> = { field: targetField }
    if (documentIndex !== undefined) {
      details.documentIndex = documentIndex
    }
    throw new NarsilError(
      ErrorCodes.EMBEDDING_NO_SOURCE,
      `All source fields for embedding target "${targetField}" are missing or empty`,
      details,
    )
  }

  return parts.join('\n')
}

function wrapAdapterError(err: unknown, targetField: string): NarsilError {
  if (err instanceof NarsilError) return err
  const message = err instanceof Error ? err.message : String(err)
  return new NarsilError(ErrorCodes.EMBEDDING_FAILED, `Embedding failed for field "${targetField}": ${message}`, {
    field: targetField,
    cause: message,
  })
}

export async function embedDocumentFields(
  document: Record<string, unknown>,
  embeddingConfig: EmbeddingFieldConfig,
  adapter: EmbeddingAdapter,
  signal?: AbortSignal,
): Promise<Set<string>> {
  const embeddedFields = new Set<string>()

  try {
    for (const [targetField, sourceFields] of Object.entries(embeddingConfig.fields)) {
      const existing = resolveFieldValue(document, targetField)
      if (existing !== undefined && existing !== null) continue

      const text = collectSourceText(document, sourceFields, targetField)

      let vector: Float32Array
      try {
        const raw = await adapter.embed(text, 'document', signal)
        vector = embeddingPrefix(
          validateVector(raw, targetField, adapter.dimensions),
          embeddingConfig.dimensions,
          targetField,
        )
      } catch (err) {
        throw wrapAdapterError(err, targetField)
      }

      setFieldValue(document, targetField, vector)
      embeddedFields.add(targetField)
    }
  } catch (err) {
    for (const field of embeddedFields) {
      deleteFieldValue(document, field)
    }
    throw err
  }

  return embeddedFields
}

function isDocumentSourceError(err: unknown): err is NarsilError {
  return (
    err instanceof NarsilError &&
    (err.code === ErrorCodes.EMBEDDING_NO_SOURCE || err.code === ErrorCodes.DOC_VALIDATION_FAILED)
  )
}

export async function embedBatchDocumentFields(
  documents: Record<string, unknown>[],
  embeddingConfig: EmbeddingFieldConfig,
  adapter: EmbeddingAdapter,
  signal?: AbortSignal,
): Promise<BatchEmbedResult> {
  const embedded = new Map<number, Set<string>>()
  const failed = new Map<number, NarsilError>()
  const callFailures = new Map<number, NarsilError>()

  try {
    for (const [targetField, sourceFields] of Object.entries(embeddingConfig.fields)) {
      const needsEmbedding: Array<{ docIndex: number; text: string }> = []

      for (let i = 0; i < documents.length; i++) {
        if (failed.has(i) || callFailures.has(i)) continue

        const doc = documents[i]
        const existing = resolveFieldValue(doc, targetField)
        if (existing !== undefined && existing !== null) continue

        try {
          const text = collectSourceText(doc, sourceFields, targetField, i)
          needsEmbedding.push({ docIndex: i, text })
        } catch (err) {
          if (isDocumentSourceError(err)) {
            failed.set(i, err)
          } else {
            throw err
          }
        }
      }

      if (needsEmbedding.length === 0) continue

      const texts = needsEmbedding.map(entry => entry.text)
      let vectors: Array<Float32Array | NarsilError>

      try {
        if (adapter.embedBatch) {
          vectors = await adapter.embedBatch(texts, 'document', signal)
        } else {
          vectors = []
          for (let start = 0; start < texts.length; start += EMBEDDING_CONCURRENCY) {
            signal?.throwIfAborted()
            const chunk = texts.slice(start, start + EMBEDDING_CONCURRENCY)
            const results = await Promise.allSettled(chunk.map(async text => adapter.embed(text, 'document', signal)))
            for (const result of results) {
              vectors.push(result.status === 'fulfilled' ? result.value : wrapAdapterError(result.reason, targetField))
            }
          }
        }
        if (vectors.length !== needsEmbedding.length) {
          throw new NarsilError(
            ErrorCodes.EMBEDDING_FAILED,
            `Adapter returned ${vectors.length} vectors for ${needsEmbedding.length} inputs on field "${targetField}"`,
            { field: targetField, expected: needsEmbedding.length, actual: vectors.length },
          )
        }
      } catch (err) {
        const error = wrapAdapterError(err, targetField)
        if (signal?.aborted) throw error
        for (const { docIndex } of needsEmbedding) callFailures.set(docIndex, error)
        continue
      }

      for (let j = 0; j < needsEmbedding.length; j++) {
        const { docIndex } = needsEmbedding[j]
        try {
          const raw = vectors[j]
          if (raw instanceof NarsilError) throw raw
          const vector = validateVector(raw, targetField, adapter.dimensions)
          setFieldValue(
            documents[docIndex],
            targetField,
            embeddingPrefix(vector, embeddingConfig.dimensions, targetField),
          )
        } catch (error) {
          failed.set(docIndex, wrapAdapterError(error, targetField))
          continue
        }

        let fieldSet = embedded.get(docIndex)
        if (!fieldSet) {
          fieldSet = new Set<string>()
          embedded.set(docIndex, fieldSet)
        }
        fieldSet.add(targetField)
      }
    }
  } catch (err) {
    for (const [docIndex, fields] of embedded) {
      for (const field of fields) {
        deleteFieldValue(documents[docIndex], field)
      }
    }
    throw err
  }

  return { embedded, failed, callFailures }
}

export interface WriteEmbedding {
  adapter: EmbeddingAdapter
  dimensions: number | undefined
  mapping: EmbeddingFieldConfig['fields']
  fields: Map<Record<string, unknown>, Set<string>>
}

export function lacksMappedVectors(
  documents: Record<string, unknown>[],
  embeddingConfig: EmbeddingFieldConfig,
): boolean {
  const targets = Object.keys(embeddingConfig.fields)
  for (const document of documents) {
    for (const target of targets) {
      const existing = resolveFieldValue(document, target)
      if (existing === undefined || existing === null) return true
    }
  }
  return false
}

export function clearWriteEmbedding(earlier: WriteEmbedding): void {
  for (const [document, fields] of earlier.fields) {
    for (const field of fields) deleteFieldValue(document, field)
  }
}

export async function embedDocumentsForWrite(
  documents: Record<string, unknown>[],
  embeddingConfig: EmbeddingFieldConfig,
  adapter: EmbeddingAdapter,
  signal: AbortSignal,
  together: boolean,
): Promise<{ embedding: WriteEmbedding; failed: Map<number, unknown>; documentFailures: Map<number, unknown> }> {
  const fields = new Map<Record<string, unknown>, Set<string>>()
  const failed = new Map<number, unknown>()
  const documentFailures = new Map<number, unknown>()
  if (together && documents.length > 1) {
    try {
      const result = await embedBatchDocumentFields(documents, embeddingConfig, adapter, signal)
      for (const [position, embedded] of result.embedded) fields.set(documents[position], embedded)
      for (const [position, error] of result.callFailures) failed.set(position, error)
      for (const [position, error] of result.failed) documentFailures.set(position, error)
    } catch (err) {
      const error = err instanceof NarsilError ? err : new NarsilError(ErrorCodes.EMBEDDING_FAILED, String(err))
      for (let position = 0; position < documents.length; position++) failed.set(position, error)
    }
  } else {
    for (let position = 0; position < documents.length; position++) {
      try {
        fields.set(
          documents[position],
          await embedDocumentFields(documents[position], embeddingConfig, adapter, signal),
        )
      } catch (err) {
        failed.set(position, err)
      }
    }
  }
  return {
    embedding: { adapter, dimensions: embeddingConfig.dimensions, mapping: embeddingConfig.fields, fields },
    failed,
    documentFailures,
  }
}
