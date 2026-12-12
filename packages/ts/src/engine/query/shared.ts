import { indexFolds } from '../../core/folding/code'
import type { PartitionIndex } from '../../core/partition'
import { createPatternWorkMeter, type SearchPatternWork } from '../../core/pattern-index/work-meter'
import { mergeBM25Levels } from '../../core/scorer'
import type { SearchClock } from '../../core/search-clock'
import { signalOfSearch } from '../../core/search-stop'
import { ErrorCodes, NarsilError } from '../../errors'
import { validQueryFilter } from '../../filters/query'
import { pruneStatsToTokens, queryStatTokens } from '../../partitioning/distributed-scoring'
import type { FanOutConfig, FanOutResult } from '../../partitioning/fan-out'
import type { PartitionManager } from '../../partitioning/manager'
import type { StatePin } from '../../partitioning/manager/state-pins'
import { partitionsIn } from '../../partitioning/partition-selection'
import type { CursorBinding } from '../../search/cursor-binding'
import type { FulltextSearchOptions, ScanTurns } from '../../search/fulltext'
import { analyseQueryPhrases, requireLoadedPhraseCode } from '../../search/phrase-code'
import { requireUsableQueryFields } from '../../search/query-fields'
import { requireSortableFields } from '../../search/sorting-code'
import { requireValidTypoTolerance } from '../../search/typo-tolerance'
import type { GlobalStatistics, ScoredDocument } from '../../types/internal'
import type { LanguageModule } from '../../types/language'
import type { QueryCoverage } from '../../types/results'
import type { BM25Params, IndexConfig } from '../../types/schema'
import type { QueryParams, SearchMode } from '../../types/search'
import type { VectorScoredResult, VectorSearcher } from '../../vector/vector-index'
import type { WorkerHitReads } from '../../workers/protocol'
import { requireLoadedVectorCode } from '../../workers/vector-code'

export interface RerankRunner {
  maxWindow: number
  score(adapter: string, query: string, documents: string[]): Promise<number[]>
}

export interface QueryContext {
  manager: PartitionManager
  language: LanguageModule
  config: IndexConfig
  workerSearch?: (
    indexName: string,
    params: QueryParams,
    globalStats: GlobalStatistics | undefined,
    partitionIds: number[] | undefined,
    patternWork: SearchPatternWork,
    bm25: BM25Params | undefined,
    reads?: WorkerHitReads,
  ) => Promise<FanOutResult | null>
  /** The state that the search answers from, which every read of a hit's document goes through. */
  pin?: StatePin
  releaseRetrieval?: () => void
  /** How a scan of the main copy shares the thread with writes while the search answers from the pinned state. */
  turns?: ScanTurns
  indexName: string
  indexBm25?: BM25Params
  broadcastStats?: (indexName: string, tokens: ReadonlySet<string>) => GlobalStatistics | undefined
  partitionIds?: number[]
  rescoreWindow?: number
  cursorBinding: CursorBinding
  /** A search uses these vector fields in place of the vector indexes that the manager holds, as on a request thread. */
  vectorSearchers?: ReadonlyMap<string, VectorSearcher>
  patternWorkCap?: number
  patternWork?: SearchPatternWork
  clock?: SearchClock
  rerank?: RerankRunner
  requirePhraseReady?: () => void
}

export interface SearchContext extends QueryContext {
  readonly patternWork: SearchPatternWork
}

export interface PinnedQueryContext extends QueryContext {
  restrictPins?: boolean
  pin: StatePin
}

export function withPatternWork(context: QueryContext): SearchContext {
  return {
    ...context,
    patternWork:
      context.patternWork ??
      createPatternWorkMeter(context.patternWorkCap, context.clock, signalOfSearch(context.turns)),
  }
}

export function partitionsFor(manager: PartitionManager, partitionIds: number[] | undefined): PartitionIndex[] {
  return partitionsIn(manager, partitionIds)
}

/**
 * Reports how much of an index one local search read.
 *
 * `totalPartitions` counts the partitions the search should have read, so a
 * search confined to a few of them counts those few. Nothing times out on a
 * single engine, and a named partition the manager does not hold is the one
 * way a local search can fail to read one.
 *
 * @param manager - The partition manager holding the documents.
 * @param partitionIds - The partitions the search was confined to, or
 * undefined where it read the whole index.
 * @returns The four figures a caller reads as {@link QueryResult.coverage}.
 */
export function coverageFor(manager: PartitionManager, partitionIds: number[] | undefined): QueryCoverage {
  if (partitionIds === undefined) {
    return {
      totalPartitions: manager.partitionCount,
      queriedPartitions: manager.partitionCount,
      timedOutPartitions: 0,
      failedPartitions: 0,
    }
  }
  const queriedPartitions = partitionsFor(manager, partitionIds).length
  return {
    totalPartitions: partitionIds.length,
    queriedPartitions,
    timedOutPartitions: 0,
    failedPartitions: partitionIds.length - queriedPartitions,
  }
}

/**
 * Works out which partitions a vector search may answer from.
 *
 * The vector index records the partition of every vector it stores, so a
 * search reads partition membership from the vector index, with no list of document ids. A vector
 * the index stored before it tracked partitions carries none. This fills those
 * in from the manager first, so every later search reads the membership the
 * index already holds.
 *
 * @param manager - The partition manager holding the documents.
 * @param vecIndex - The vector index the search runs against.
 * @param partitionIds - The partitions the search may answer from, or
 * undefined to search the whole index.
 * @returns The partitions to confine the search to, or undefined where the
 * caller named none.
 */
export function partitionsForVectorSearch(
  manager: PartitionManager,
  vecIndex: VectorSearcher,
  partitionIds: number[] | undefined,
): ReadonlySet<number> | undefined {
  if (partitionIds === undefined) {
    return undefined
  }
  if (!vecIndex.partitionsKnown()) {
    vecIndex.assignPartitions(docId => manager.partitionIdOf(docId))
  }
  return new Set(partitionIds)
}

export function scoringConfigFor(params: QueryParams, context: QueryContext): FanOutConfig {
  const scoringMode = params.scoring ?? context.config.defaultScoring ?? 'local'
  if (scoringMode !== 'broadcast') {
    return { scoringMode, partitionIds: context.partitionIds }
  }
  const broadcastStats = context.broadcastStats
  if (broadcastStats === undefined) {
    return { scoringMode, globalStats: undefined, partitionIds: context.partitionIds }
  }
  const tokens = statTokensOf(params, context)
  const stats = broadcastStats(context.indexName, tokens)
  return {
    scoringMode,
    globalStats: stats === undefined ? undefined : pruneStatsToTokens(stats, tokens),
    partitionIds: context.partitionIds,
  }
}

function statTokensOf(params: QueryParams, context: QueryContext): Set<string> {
  const term = params.term
  if (term === undefined || term.trim().length === 0) return new Set()
  const { manager } = context
  const analysis = {
    ...manager.analysis,
    synonyms: manager.synonyms,
    folds: indexFolds(manager.config.foldMarks, manager.language),
  }
  return queryStatTokens(term, context.language, analysis, {
    partitions: partitionsFor(manager, context.partitionIds),
    expansion: { options: params, schema: context.config.schema },
  })
}

export function broadcastStatsForWorker(params: QueryParams, scoring: FanOutConfig): GlobalStatistics | undefined {
  if (scoring.scoringMode !== 'broadcast') return undefined
  const term = params.term
  if (term === undefined || term.trim().length === 0) return undefined
  return scoring.globalStats
}

export function bm25SettingFor(params: QueryParams, context: QueryContext): BM25Params | undefined {
  return mergeBM25Levels(params.bm25, context.indexBm25 ?? context.config.bm25)
}

export function searchOptionsFor(params: QueryParams, context: SearchContext): FulltextSearchOptions {
  const { manager, patternWork } = context
  return {
    bm25Params: bm25SettingFor(params, context),
    stopWords: manager.analysis.stopWords,
    customTokenizer: manager.analysis.customTokenizer,
    synonyms: manager.synonyms,
    patternWork,
    turns: context.turns,
    folds: indexFolds(manager.config.foldMarks, manager.language),
  }
}

export function vectorResultsToScored(results: VectorScoredResult[]): ScoredDocument[] {
  return results.map(r => ({
    docId: r.docId,
    score: r.score,
    termFrequencies: {},
    fieldLengths: {},
    idf: {},
  }))
}

export function vectorSearchersOf(context: QueryContext): ReadonlyMap<string, VectorSearcher> {
  return context.vectorSearchers ?? context.manager.getVectorIndexes()
}

export function resolveVectorIndex(context: QueryContext, fieldName: string): VectorSearcher | undefined {
  return vectorSearchersOf(context).get(fieldName)
}

const SEARCH_MODES: ReadonlySet<string> = new Set<SearchMode>(['fulltext', 'vector', 'hybrid'])

export function requireKnownMode(params: QueryParams): void {
  if (params.mode === undefined || SEARCH_MODES.has(params.mode)) return
  throw new NarsilError(
    ErrorCodes.SEARCH_INVALID_MODE,
    `A search takes the mode "fulltext", "vector", or "hybrid", while this query names "${String(params.mode)}"`,
    { mode: String(params.mode), modes: [...SEARCH_MODES] },
  )
}

function requireBooleanPartialWords(params: QueryParams): void {
  const setting: unknown = params.partialWords
  if (setting === undefined || typeof setting === 'boolean') return
  throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'The "partialWords" query option takes true or false', {
    option: 'partialWords',
    received: setting === null ? 'null' : typeof setting,
  })
}

export function validQueryParams(params: QueryParams, config: IndexConfig): QueryParams {
  const strict = config.strict === true
  requireValidTypoTolerance(params)
  requireBooleanPartialWords(params)
  requireSortableFields(params.sort, config.schema, strict)
  const filters = validQueryFilter(params.filters, config.schema)
  requireUsableQueryFields(params, config.schema, strict)
  return filters === params.filters ? params : { ...params, filters }
}

export function requireUsablePhrases(params: QueryParams, context: QueryContext): void {
  if (params.term === undefined) return
  const quoted = analyseQueryPhrases(params.term, context.language, context.manager.analysis)
  if (quoted === null || quoted.keptPhraseCount === 0) return
  requireLoadedPhraseCode().requirePhrasesWithinLimits(quoted, context.config.trackPositions !== false)
  context.requirePhraseReady?.()
}

export function requireVectorSearchable(params: QueryParams, context: QueryContext, needsVector: boolean): void {
  if (!needsVector) return
  const field = params.vector?.field
  if (field === undefined) {
    throw new NarsilError(
      ErrorCodes.SEARCH_INVALID_MODE,
      `A "${params.mode}" query needs a vector clause naming the field to search`,
      { mode: params.mode },
    )
  }
  if (vectorSearchersOf(context).has(field)) {
    const vectorCode = requireLoadedVectorCode()
    vectorCode.requireUsableQueryVector(params.vector?.value)
    vectorCode.requireUsableVectorOptions(params.vector)
    return
  }
  throw new NarsilError(
    ErrorCodes.SEARCH_INVALID_FIELD,
    `Field "${field}" has no vector index, so a vector search cannot use it`,
    { field, vectorFields: [...vectorSearchersOf(context).keys()] },
  )
}
