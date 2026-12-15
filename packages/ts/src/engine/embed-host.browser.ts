import type { OptionalCodeHost } from './optional-code-host'

type EngineNames = Pick<
  OptionalCodeHost,
  'EMBEDDING_CONCURRENCY' | 'ErrorCodes' | 'MAX_CALLS_ACROSS_INDEX_CHANGES' | 'NarsilError'
>

export let EMBEDDING_CONCURRENCY: EngineNames['EMBEDDING_CONCURRENCY']
export let ErrorCodes: EngineNames['ErrorCodes']
export let MAX_CALLS_ACROSS_INDEX_CHANGES: EngineNames['MAX_CALLS_ACROSS_INDEX_CHANGES']
export let NarsilError: EngineNames['NarsilError']
export type NarsilError = InstanceType<EngineNames['NarsilError']>

export function bindEmbedHost(host: EngineNames): void {
  ;({ EMBEDDING_CONCURRENCY, ErrorCodes, MAX_CALLS_ACROSS_INDEX_CHANGES, NarsilError } = host)
}
