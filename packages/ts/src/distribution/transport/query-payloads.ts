import type { BM25Params } from '../../types/schema'
import type { SortField as QuerySortField } from '../../types/search'

export interface SortField {
  field: string
  direction: 'asc' | 'desc'
  mode?: QuerySortField['mode']
}

export interface WireGroupConfig {
  fields: string[]
  maxPerGroup: number
  limit: number | null
}

export interface WireGroupEntry {
  values: Record<string, unknown>
  scored: ScoredEntry[]
}

export interface WirePinnedEntry {
  docId: string
  position: number
}

export interface WireVectorQueryParams {
  field: string
  value: number[] | null
  text: string | null
  similarity: number | null
  metric: 'cosine' | 'dotProduct' | 'euclidean' | null
  efSearch: number | null
  oversample: number | null
  rescoreWindow: number | null
}

export interface WireHybridConfig {
  strategy: 'rrf' | 'linear' | null
  k: number | null
  alpha: number | null
  depth: number | null
}

export interface WireFacetRange {
  from: number
  to: number
}

export interface WireFacetField {
  field: string
  sort: 'asc' | 'desc' | null
  ranges: WireFacetRange[] | null
}

export interface WireQueryParams {
  term: string | null
  filters: Record<string, unknown> | null
  sort: SortField[] | null
  group: WireGroupConfig | null
  facets: WireFacetField[] | null
  facetSize: number | null
  limit: number
  offset: number
  searchAfter: string | null
  fields: string[] | null
  boost: Record<string, number> | null
  tolerance: number | null
  threshold: number | null
  includeScores: boolean | null
  scoring: 'local' | 'dfs' | 'broadcast'
  termMatch: 'all' | 'any' | number | null
  prefixLength: number | null
  prefix: boolean | null
  partialWords: boolean | null
  exact: boolean | null
  pinned: WirePinnedEntry[] | null
  bm25?: BM25Params | null
  indexBm25?: BM25Params | null
  analysisGeneration?: number
  mode: 'fulltext' | 'vector' | 'hybrid' | null
  vector: WireVectorQueryParams | null
  hybrid: WireHybridConfig | null
}

export interface GlobalStatistics {
  totalDocuments: number
  docFrequencies: Record<string, number>
  totalFieldLengths: Record<string, number>
  averageFieldLengths: Record<string, number>
}

export interface WireHighlightConfig {
  fields: string[] | null
  before: string
  after: string
  maxSnippetLength: number
}

export interface ScoredEntry {
  docId: string
  score: number | null
  sortValues: unknown[] | null
}

export interface FacetBucket {
  value: string
  count: number
}

export interface PartitionSearchResult {
  partitionId: number
  scored: ScoredEntry[]
  totalHits: number
}

export interface SearchPayload {
  indexName: string
  indexUuid?: string
  partitionIds: number[]
  params: WireQueryParams
  globalStats: GlobalStatistics | null
  facetShardSize: number | null
  keepAliveMs?: number | null
}

export interface SearchResultPayload {
  results: PartitionSearchResult[]
  facets: Record<string, FacetBucket[]> | null
  facetErrorBounds: Record<string, number> | null
  groups: WireGroupEntry[] | null
  contextId?: string | null
}

export interface FetchDocumentId {
  docId: string
  partitionId: number
}

export interface FetchPayload {
  indexName: string
  documentIds: FetchDocumentId[]
  fields: string[] | null
  vectors?: boolean | null
  highlight: WireHighlightConfig | null
  contextId?: string | null
  releaseContext?: boolean | null
}

export interface FetchedDocument {
  docId: string
  document: Record<string, unknown>
  highlights: Record<string, string[]> | null
}

export interface FetchResultPayload {
  documents: FetchedDocument[]
}

export interface StatsExpansionPayload {
  tolerance?: number | null
  prefixLength?: number | null
  prefix?: boolean | null
  partialWords?: boolean | null
  exact?: boolean | null
  fields?: string[] | null
}

export interface StatsPayload {
  indexName: string
  partitionIds: number[]
  terms: string[]
  expansion?: StatsExpansionPayload | null
  tokens?: string[] | null
  analysisGeneration?: number
}

export interface StatsResultPayload {
  totalDocuments: number
  docFrequencies: Record<string, number>
  totalFieldLengths: Record<string, number>
  expanded?: string[] | null
}

export interface CountPayload {
  indexName: string
  partitionIds: number[]
  everyCopy?: boolean | null
}

export interface PartitionCountEntry {
  partitionId: number
  documentCount: number
  estimatedMemoryBytes: number
  savedBytes?: number
  vectorSavedBytes?: number
  logBytes?: number
}

export interface CountResultPayload {
  partitions: PartitionCountEntry[]
  language: string
}

export interface ListPayload {
  indexName: string
  partitionIds: number[]
  cursor: string | null
  limit: number
  filters: Record<string, unknown> | null
  sort: SortField[] | null
  fields: string[] | null
  vectors?: boolean | null
}

export interface ListEntryWire {
  docId: string
  document: Record<string, unknown>
  sortValues: unknown[] | null
}

export interface ListResultPayload {
  entries: ListEntryWire[]
  total: number
  hasMore: boolean
}

export interface SuggestPayload {
  indexName: string
  partitionIds: number[]
  prefix: string
  limit: number
  analysisGeneration?: number
}

export interface SuggestResultPayload {
  terms: Array<{ term: string; documentFrequency: number }>
  analysisStale: boolean
}

export interface PreflightPayload {
  indexName: string
  indexUuid?: string
  partitionIds: number[]
  params: WireQueryParams
}

export interface PreflightResultPayload {
  count: number
  analysisStale: boolean
}
