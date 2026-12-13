export { indexFolds, loadFoldingForQuery } from '../core/folding/code'
export { generateId } from '../core/id-generator'
export { mergeEntries } from '../core/merges/entries'
export { compareCodePoints, exceedsCodePoints, sortModeOf } from '../core/ordering'
export { compareScores } from '../core/ordering/scores'
export { computeOrdinalLayout } from '../core/partition/composite/filters'
export { scoreSegments } from '../core/partition/composite/search'
export { partitionDocumentFrequency } from '../core/partition/document-frequency'
export { scoreFulltext } from '../core/partition/search'
export { createPatternWorkMeter } from '../core/pattern-index/work-meter'
export { resolveProjection } from '../core/projection'
export { mergeBM25Levels } from '../core/scorer'
export { importOptionalReads } from '../engine/optional-reads-code'
export { loadQueryCode } from '../engine/query'
export { fillHits } from '../engine/query/assemble'
export { loadRerankRuntime } from '../engine/query/fixed-depth-code'
export { runtimeHost } from '../engine/query/runtime-host'
export {
  requireKnownMode,
  requireUsablePhrases,
  requireVectorSearchable,
  scoringConfigFor,
  searchOptionsFor,
  validQueryParams,
} from '../engine/query/shared'
export { answerFromOneState } from '../engine/query/state'
export { vectorQueryHost } from '../engine/query/vector-query-host'
export { loadResolveVectorText } from '../engine/resolve-vector-text-code'
export { clampLimit, clampOffset, now, validateIndexName } from '../engine/validation'
export { ErrorCodes, isNarsilError, NarsilError } from '../errors'
export { broadcastStatsFor, phraseReadinessOf, runEngineQuery } from '../narsil/reads'
export { queryStatTokens } from '../partitioning/distributed-scoring'
export { fanOutQuery } from '../partitioning/fan-out'
export { partitionsIn } from '../partitioning/partition-selection'
export { loadDigest } from '../persistence/digest-code'
export { flattenSchema } from '../schema/validator'
export { isWordIndexedFieldType } from '../schema/validator/field-type'
export { decodeScore, encodeScore } from '../score-encoding'
export { sortSignatureOf } from '../search/cursor'
export { bindingBytes, lazyQueryBinding } from '../search/cursor-binding'
export { decodeCursorText, encodeCursorText } from '../search/cursor-codec'
export { loadMessagePackForStoredValues } from '../search/object-values'
export { requireWithinResultWindow } from '../search/pagination'
export { normalizeSort, sortModesOf } from '../search/sorting'
export { requireLoadedVectorCode } from '../workers/vector-code'

type Host = typeof import('./host')
export type SearchServices = [
  answerFromOneState: Host['answerFromOneState'],
  bindingBytes: Host['bindingBytes'],
  broadcastStatsFor: Host['broadcastStatsFor'],
  phraseReadinessOf: Host['phraseReadinessOf'],
  clampOffset: Host['clampOffset'],
  computeOrdinalLayout: Host['computeOrdinalLayout'],
  scoreFulltext: Host['scoreFulltext'],
  scoreSegments: Host['scoreSegments'],
  partitionDocumentFrequency: Host['partitionDocumentFrequency'],
  encodeScore: Host['encodeScore'],
  decodeScore: Host['decodeScore'],
  decodeCursorText: Host['decodeCursorText'],
  encodeCursorText: Host['encodeCursorText'],
  exceedsCodePoints: Host['exceedsCodePoints'],
  fanOutQuery: Host['fanOutQuery'],
  fillHits: Host['fillHits'],
  importOptionalReads: Host['importOptionalReads'],
  isWordIndexedFieldType: Host['isWordIndexedFieldType'],
  lazyQueryBinding: Host['lazyQueryBinding'],
  loadFoldingForQuery: Host['loadFoldingForQuery'],
  loadMessagePackForStoredValues: Host['loadMessagePackForStoredValues'],
  loadQueryCode: Host['loadQueryCode'],
  loadRerankRuntime: Host['loadRerankRuntime'],
  loadResolveVectorText: Host['loadResolveVectorText'],
  mergeBM25Levels: Host['mergeBM25Levels'],
  mergeEntries: Host['mergeEntries'],
  queryStatTokens: Host['queryStatTokens'],
  requireKnownMode: Host['requireKnownMode'],
  requireUsablePhrases: Host['requireUsablePhrases'],
  requireVectorSearchable: Host['requireVectorSearchable'],
  runEngineQuery: Host['runEngineQuery'],
  runtimeHost: Host['runtimeHost'],
  scoringConfigFor: Host['scoringConfigFor'],
  searchOptionsFor: Host['searchOptionsFor'],
  sortModeOf: Host['sortModeOf'],
  validQueryParams: Host['validQueryParams'],
  validateIndexName: Host['validateIndexName'],
  vectorQueryHost: Host['vectorQueryHost'],
]
export function bindMultiSearchHost(
  _host: import('../engine/optional-code-host').OptionalCodeHost,
  _services: SearchServices,
): void {}
