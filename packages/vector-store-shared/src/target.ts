import type {
  AnyDocument,
  BatchResult,
  GetOptions,
  IndexInfo,
  IndexStats,
  InsertOptions,
  ListParams,
  ListResult,
  Narsil,
  QueryParams,
  QueryResult,
  SchemaDefinition,
  WriteOptions,
} from '@delali/narsil'
import type { NarsilClient } from '@delali/narsil/client'
import { ErrorCodes, NarsilError } from '@delali/narsil/client'

export type NarsilTarget = Narsil | NarsilClient

export type NarsilMetricName = 'cosine' | 'dotProduct' | 'euclidean'

export interface VectorIndexDefinition {
  schema: SchemaDefinition
  vectorPromotion: { hnswConfig: { metric: NarsilMetricName } }
}

export interface VectorStoreTarget {
  createIndex(name: string, config: VectorIndexDefinition): Promise<void>
  dropIndex(name: string): Promise<void>
  listIndexes(): IndexInfo[] | Promise<IndexInfo[]>
  getStats(indexName: string): IndexStats | Promise<IndexStats>
  query(indexName: string, params: QueryParams): Promise<QueryResult>
  insertBatch(indexName: string, documents: AnyDocument[], options?: InsertOptions): Promise<BatchResult>
  updateBatch(
    indexName: string,
    updates: Array<{ docId: string; document: AnyDocument }>,
    options?: WriteOptions,
  ): Promise<BatchResult>
  removeBatch(indexName: string, docIds: string[], options?: WriteOptions): Promise<BatchResult>
  getMultiple(indexName: string, docIds: string[], options?: GetOptions): Promise<Map<string, AnyDocument>>
  listDocuments(indexName: string, params?: ListParams): Promise<ListResult>
}

const TARGET_METHODS: ReadonlyArray<keyof VectorStoreTarget> = [
  'createIndex',
  'dropIndex',
  'listIndexes',
  'getStats',
  'query',
  'insertBatch',
  'updateBatch',
  'removeBatch',
  'getMultiple',
  'listDocuments',
]

function typedTarget(narsil: NarsilTarget): VectorStoreTarget {
  return narsil
}

export function vectorStoreTargetOf(narsil: unknown): VectorStoreTarget {
  if (typeof narsil !== 'object' || narsil === null) {
    throw new NarsilError(
      ErrorCodes.CONFIG_INVALID,
      'The vector store needs an engine from createNarsil() or a client from createNarsilClient() as its narsil setting',
    )
  }
  const record = narsil as Record<string, unknown>
  const missing = TARGET_METHODS.filter(method => typeof record[method] !== 'function')
  if (missing.length > 0) {
    throw new NarsilError(
      ErrorCodes.CONFIG_INVALID,
      `The narsil setting lacks ${missing.join(', ')}, so it is neither an engine from createNarsil() nor a client from createNarsilClient()`,
      { missing },
    )
  }
  return typedTarget(narsil as NarsilTarget)
}
