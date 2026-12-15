import type { OptionalCodeHost } from './optional-code-host'

export { ErrorCodes, NarsilError } from '../errors'
export { EMBEDDING_CONCURRENCY, MAX_CALLS_ACROSS_INDEX_CHANGES } from './constants'

export function bindEmbedHost(_host: OptionalCodeHost): void {}
