import { ErrorCodes, MAX_CALLS_ACROSS_INDEX_CHANGES, NarsilError } from '#platform/embed-host'

import type { EmbeddingAdapter } from '../types/adapters'
import type { QueryParams, VectorQueryConfig } from '../types/search'
import { embeddingPrefix, validateVector } from './embedding-vector'
import type { IndexRegistryEntry } from './registry-entry'

export type QueryEmbeddings = Map<EmbeddingAdapter, Map<string, Promise<Float32Array>>>

type Binding = Pick<IndexRegistryEntry, 'embeddingAdapter' | 'embeddingAdapterName' | 'config'>

export interface EmbeddedQuery {
  matches(entry: Binding): boolean
  cache: QueryEmbeddings
  params: QueryParams
  embeddings: number
}

export async function embedQueryWithAdapterOf(
  indexName: string,
  params: QueryParams,
  entry: Binding,
  signal: AbortSignal,
  earlier: EmbeddedQuery | null,
  cache: QueryEmbeddings = earlier?.cache ?? new Map(),
): Promise<EmbeddedQuery> {
  const dimensions = entry.config.embedding?.dimensions
  const adapter = entry.embeddingAdapter
  if (earlier?.matches(entry)) return earlier
  const embeddings = earlier?.embeddings ?? 0
  if (embeddings >= MAX_CALLS_ACROSS_INDEX_CHANGES) {
    throw new NarsilError(
      ErrorCodes.WORKER_BUSY,
      `Changes to index "${indexName}" replaced its embedding adapter after each of ${embeddings} query embeddings`,
      { indexName, embeddings },
    )
  }
  return {
    matches: next => adapter === next.embeddingAdapter && dimensions === next.config.embedding?.dimensions,
    cache,
    params: await resolveVectorText(params, adapter, signal, entry.embeddingAdapterName, dimensions, cache),
    embeddings: embeddings + 1,
  }
}

export async function resolveVectorText(
  params: QueryParams,
  embeddingAdapter: EmbeddingAdapter | null,
  signal: AbortSignal,
  embeddingAdapterName?: string | null,
  dimensions?: number,
  cache?: QueryEmbeddings,
): Promise<QueryParams> {
  if (params.vector?.text === undefined) return params
  if (params.vector.value !== undefined) {
    throw new NarsilError(ErrorCodes.EMBEDDING_CONFIG_INVALID, "Vector query cannot have both 'text' and 'value'")
  }

  if (!embeddingAdapter) {
    throw new NarsilError(
      ErrorCodes.EMBEDDING_CONFIG_INVALID,
      embeddingAdapterName
        ? `Vector query with 'text' needs embedding adapter "${embeddingAdapterName}", which is not registered on this engine. Register it with registerEmbeddingAdapter or supply a raw vector.`
        : "Vector query with 'text' requires an embedding adapter on the index or instance",
      embeddingAdapterName ? { adapter: embeddingAdapterName } : undefined,
    )
  }

  if (typeof params.vector.text !== 'string') {
    throw new NarsilError(
      ErrorCodes.DOC_VALIDATION_FAILED,
      `Vector query 'text' must be a string, got ${typeof params.vector.text}`,
    )
  }
  if (params.vector.text.length === 0) {
    throw new NarsilError(ErrorCodes.DOC_VALIDATION_FAILED, "Vector query 'text' must not be empty")
  }
  const { text, field } = params.vector
  let values = cache?.get(embeddingAdapter)
  if (cache && !values) {
    values = new Map()
    cache.set(embeddingAdapter, values)
  }
  let pending = values?.get(text)
  if (!pending) {
    pending = embedText(embeddingAdapter, text, field, signal)
    values?.set(text, pending)
  }
  const value = embeddingPrefix(await pending, dimensions, field)
  const resolved: VectorQueryConfig = { ...params.vector, value: Array.from(value) }
  delete resolved.text
  return { ...params, vector: resolved }
}

async function embedText(adapter: EmbeddingAdapter, text: string, field: string, signal: AbortSignal) {
  let raw: unknown
  try {
    raw = await adapter.embed(text, 'query', signal)
  } catch (err) {
    if (err instanceof NarsilError) throw err
    const message = err instanceof Error ? err.message : String(err)
    throw new NarsilError(ErrorCodes.EMBEDDING_FAILED, `The embedding adapter cannot embed the query: ${message}`, {
      cause: message,
    })
  }
  return validateVector(raw, field, adapter.dimensions).slice()
}
