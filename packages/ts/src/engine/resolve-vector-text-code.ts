import type { QueryParams } from '../types/search'
import type { EngineCore } from './core'
import { loadEmbedCode } from './embed-code'
import type { EmbeddedQuery, QueryEmbeddings } from './resolve-vector-text'

export { loadEmbedCode as loadResolveVectorText }

export async function embeddedFor(
  core: EngineCore,
  indexName: string,
  params: QueryParams,
  signal: AbortSignal,
  earlier: EmbeddedQuery | null,
  cache?: QueryEmbeddings,
): Promise<EmbeddedQuery | null> {
  if (params.vector?.text === undefined) return null
  const { embedQueryWithAdapterOf } = await loadEmbedCode()
  return embedQueryWithAdapterOf(indexName, params, core.requireIndex(indexName), signal, earlier, cache)
}
