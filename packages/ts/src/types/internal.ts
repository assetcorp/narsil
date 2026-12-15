import type { GroupSynonyms } from '../core/synonyms/types'
import type { QuerySuggestionsSetting, QuerySuggestionsSource } from './query-suggestions'
import type { BM25FieldParams, PartitionConfig, ScoringMode, VectorIndexConfig } from './schema'

export interface PostingEntry {
  docId: string
  termFrequency: number
  fieldName: string
  positions: number[]
}

export interface PostingList {
  docFrequency: number
  postings: PostingEntry[]
}

export interface FieldNameTable {
  names: string[]
  indexMap: Map<string, number>
}

export interface PostingListView {
  readonly length: number
  readonly docIds: ArrayLike<number>
  readonly termFrequencies: ArrayLike<number>
  readonly fieldNameIndices: ArrayLike<number>
  readonly positions: ReadonlyArray<readonly number[] | undefined> | null
  positionCountAt?(row: number): number
  readonly holdsPositions?: boolean
  copyPositionsAt?(row: number, target: Uint32Array, offset: number): number
  readonly positionStore?: Uint32Array | null
  positionStartAt?(row: number): number
  readonly docIdSet: { readonly size: number }
  readonly deletedDocs: { readonly size: number; has(internalId: number): boolean }
  readonly totalTermFrequency: number
  readonly structureRevision: number
  readonly ordered: boolean
  storedBlockBounds?(): StoredBlockBounds | null
}

export interface StoredBlockBounds {
  structureRevision: number
  blockCount: number
  entryEnd: Int32Array
  maxTermFrequency: Int32Array
  minFieldLength: Float64Array
  maxEntriesPerDocument: Int32Array
  documentCount: Int32Array
}

export interface StoredDocument {
  fields: Record<string, unknown>
  fieldLengths: Record<string, number>
}

export interface InternalIdResolver {
  toExternal(internalId: number): string | undefined
  toInternal(externalId: string): number | undefined
  isLive(internalId: number): boolean
}

export interface NumericIndexEntry {
  value: number
  docId: number
}

export interface GeopointEntry {
  lat: number
  lon: number
  docId: number
}

export interface VectorEntry {
  docId: string
  vector: Float32Array
  magnitude: number
}

export interface SerializedPatternIndex {
  docIds: string[]
  runs: Record<string, unknown>
}

export interface SerializablePartition {
  indexName: string
  partitionId: number
  totalPartitions: number
  language: string
  schema: Record<string, string>
  docCount: number
  avgDocLength: number
  documents: Record<string, { fields: Record<string, unknown>; fieldLengths: Record<string, number> }>
  invertedIndex: Record<
    string,
    {
      docFrequency: number
      postings: Array<{
        docId: string
        termFrequency: number
        field: string
        positions: number[]
      }>
    }
  >
  fieldIndexes: {
    numeric: Record<string, Array<{ value: number; docId: string }>>
    boolean: Record<string, { trueDocs: string[]; falseDocs: string[] }>
    enum: Record<string, Record<string, string[]>>
    geopoint: Record<string, Array<{ lat: number; lon: number; docId: string }>>
    pattern?: Record<string, SerializedPatternIndex>
  }
  surfaceForms?: SerializedSurfaceForms
  vectorData?: Record<
    string,
    {
      dimension: number
      vectors: Array<{ docId: string; vector: number[] }>
      hnswGraph: null | {
        entryPoint: string | null
        maxLayer: number
        m: number
        efConstruction: number
        metric?: 'cosine' | 'dotProduct' | 'euclidean'
        nodes: Array<[string, number, Array<[number, string[]]>]>
      }
      codes?: {
        bits: number
        centroid: number[]
        records: Uint8Array
      } | null
    }
  >
  statistics: {
    totalDocuments: number
    totalFieldLengths: Record<string, number>
    averageFieldLengths: Record<string, number>
    docFrequencies: Record<string, number>
  }
}

export interface NamedAnalysisSettings {
  language: string
  tokenizer?: string
  stopWords?: string
  stopWordList?: string[]
  foldMarks?: boolean
}

export interface PendingAnalysisMetadata extends NamedAnalysisSettings {
  generation: number
}

export interface IndexMetadata {
  indexName: string
  /** Number of documents represented by the last completed checkpoint. */
  documentCount?: number
  /** The saved size of the last completed checkpoint. */
  savedBytes?: number
  /** The identity a cluster gave the index at creation; absent on a single engine. */
  indexUuid?: string
  /** The partitions this copy holds, which a cluster node answers a partition-stores request from. */
  heldPartitions?: number[]
  schema: Record<string, string>
  language: string
  partitionCount: number
  bm25Params: { k1: number; b: number; fields?: Record<string, BM25FieldParams> }
  createdAt: number
  engineVersion: string
  vectorFields?: Record<string, { dimension: number; metric: string; quantization: string }>
  embedding?: IndexEmbeddingMetadata
  /** Persisted so recovered indexes keep collecting surface forms. */
  surfaceForms?: boolean
  analysisRevision?: string
  arrayPositionGap?: number
  tokenizer?: string
  stopWords?: string
  stopWordList?: string[]
  foldMarks?: boolean
  analysisGeneration?: number
  pendingAnalysis?: PendingAnalysisMetadata
  partitionLimits?: PartitionConfig
  defaultScoring?: ScoringMode
  trackPositions?: boolean
  textStorage?: 'memory' | 'disk'
  strict?: boolean
  returnVectors?: boolean
  required?: string[]
  vectorPromotion?: VectorIndexConfig
  patternValueLimit?: number
  synonyms?: unknown
  sync?: StoredSyncSetting
  syncActive?: boolean
  syncEpoch?: string
  changes?: StoredChangesSetting
  querySuggestions?: StoredQuerySuggestions
}

export interface StoredQuerySuggestions {
  querySuggestions?: QuerySuggestionsSetting
  bannedQueries?: string[]
  querySuggestionsSource?: QuerySuggestionsSource
}

export interface StoredSyncSetting {
  enabled: boolean
  historyMaxAgeMs?: number
  historyMaxBytes?: number
}

export interface StoredChangesSetting {
  enabled: boolean
  previousDocument?: boolean
  historyMaxAgeMs?: number
  historyMaxBytes?: number
}

/** Persisted so recovery can restore field mappings and rebind the adapter by
 * name; the name is absent when the index was configured with a bare instance. */
export interface IndexEmbeddingMetadata {
  dimensions?: number
  adapter?: string
  fields: Record<string, string | string[]>
}

export interface GlobalStatistics {
  commonFields?: ReadonlyMap<string, string>
  totalDocuments: number
  docFrequencies: Record<string, number>
  totalFieldLengths: Record<string, number>
  averageFieldLengths: Record<string, number>
}

export interface ScoredDocument {
  docId: string
  score: number
  termFrequencies: Record<string, number>
  fieldLengths: Record<string, number>
  idf: Record<string, number>
}

export interface InternalSearchResult {
  scored: ScoredDocument[]
  totalMatched: number
  /**
   * Every document the query matches, as external ids, present when the
   * caller asked for the id form. A facet count reads this rather than the
   * returned page.
   */
  matchedIds?: string[]
  /**
   * Every document the query matches, as a bit per ordinal in the searched
   * partition's ordinal space, present when the caller asked for the ordinal
   * form. Another copy of the partition numbers its ordinals differently, so
   * a result that crosses a thread or process must carry `matchedIds`
   * instead.
   */
  matchedOrdinalBitset?: Uint32Array
}

/**
 * Persisted surface-form dictionary of one partition. Keys are the
 * unstemmed display tokens; the value is the occurrence count when the
 * surface equals its index token, or `[count, indexToken]` when stemming
 * changed it.
 */
export type SerializedSurfaceForms = Record<string, number | [number, string]>

export interface ExpandedTermMember {
  token: string
  factor: number
  partialFactor: number
}

export interface ExpandedTermGroup {
  token: string
  members: ExpandedTermMember[]
  typoMatches: boolean
  synonyms?: GroupSynonyms
}

export interface FoldedQueryTerm {
  token: string
  typoMatches: readonly string[]
  variants: readonly string[]
  group: ExpandedTermGroup | null
}

export interface AnalysedPhrase {
  key: string
  tokens: readonly string[]
  offsets: readonly number[]
  written?: readonly string[]
  variants?: ReadonlyArray<readonly string[]>
}

export interface InternalSearchParams {
  queryTokens: Array<{ token: string; position: number }>
  phrases?: readonly AnalysedPhrase[]
  phraseWork?: import('../core/pattern-index/types').PatternWorkMeter
  termGroups?: ExpandedTermGroup[]
  foldedTerms?: FoldedQueryTerm[]
  partialFields?: string[]
  fields?: string[]
  boost?: Record<string, number>
  tolerance?: number
  prefixLength?: number
  exact?: boolean
  bm25Params?: import('../types/schema').BM25Params
  globalStats?: GlobalStatistics
  maxResults?: number
  termMatch?: import('../types/search').TermMatchPolicy
  filterBitset?: Uint32Array
  collectComponents?: boolean
  /**
   * Asks the search to report every matching document alongside the scored
   * page, for facet counting. `'ordinals'` returns a bit per ordinal and is
   * the form for a same-process caller; `'ids'` returns external ids, which
   * survive a thread or process boundary.
   */
  collectMatchedSet?: 'ids' | 'ordinals'
}
