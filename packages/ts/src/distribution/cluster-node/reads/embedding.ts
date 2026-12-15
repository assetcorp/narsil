import { type QueryEmbeddings, resolveVectorText } from '../../../engine/resolve-vector-text'
import { ErrorCodes, NarsilError } from '../../../errors'
import { engineCoreOf, queryReadOptionsOf } from '../../../narsil/internals'
import { validateEmbeddingConfig } from '../../../schema/embedding-validator'
import type { EmbeddingAdapter } from '../../../types/adapters'
import type { QueryParams } from '../../../types/search'
import type { ClusterReadDeps } from './scatter'
import type { ClusterVectorSettings } from './vector-reads'

const validated = new WeakMap<ClusterVectorSettings, EmbeddingAdapter>()

export function querySignal(deps: ClusterReadDeps, params: QueryParams) {
  const external = queryReadOptionsOf(params)?.signal
  return external ? AbortSignal.any([external, deps.shutdownSignal]) : deps.shutdownSignal
}

export async function embedClusterQuery(
  deps: ClusterReadDeps,
  settings: ClusterVectorSettings,
  params: QueryParams,
  cache: QueryEmbeddings | undefined,
  signal: AbortSignal,
): Promise<QueryParams> {
  const core = engineCoreOf(deps.engine)
  if (!core) throw new NarsilError(ErrorCodes.EMBEDDING_CONFIG_INVALID, 'This node has no embedding registry')
  const embedding = settings.embedding
  const name = embedding?.adapter
  const adapter = name !== undefined ? core.embeddingAdapters.get(name) : embedding && deps.config.engine?.embedding
  if (embedding && adapter && validated.get(settings) !== adapter) {
    validateEmbeddingConfig(embedding, settings.schema, adapter)
    validated.set(settings, adapter)
  }
  signal.throwIfAborted()
  const resolved = await resolveVectorText(params, adapter ?? null, signal, name, embedding?.dimensions, cache)
  signal.throwIfAborted()
  return resolved
}
