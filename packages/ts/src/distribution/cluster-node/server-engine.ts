import { ErrorCodes, NarsilError } from '../../errors'
import { bindIndexReads } from '../../narsil/index-reads'
import { bindRerankWindowSource, rerankWindowCapOf } from '../../narsil/internals'
import { bindEngineWriteBlock } from '../../narsil/write-blocks'
import { bindQuerySuggestions, boundQuerySuggestionsOf } from '../../query-suggestions/providers'
import { bindChangesServing, changesServingSourceOf } from '../../server/changes/serving'
import { bindShutdownStart, shutdownStartOf } from '../../server/shutdown-start'
import { bindSyncServing, syncServingSourceOf } from '../../server/sync/serving'
import type { Narsil } from '../../types/engine'
import type { AnyDocument, BM25Params, IndexConfig, InsertOptions, WriteOptions } from '../../types/schema'
import type { GetOptions, ListParams, QueryParams, SuggestParams } from '../../types/search'
import type { SyncSetting, SyncStatus } from '../../types/sync'
import type { SynonymRule } from '../../types/synonyms'
import type { ClusterNode, CreateIndexOptions } from './types'

/**
 * How {@link clusterNodeEngine} shapes the operations it forwards.
 *
 * @public
 */
export interface ClusterEngineOptions {
  /** Every index created through the adapter is spread with these settings, and with the cluster defaults otherwise. */
  createIndex?: CreateIndexOptions
}

function unsupported(operation: string): never {
  throw new NarsilError(
    ErrorCodes.CLUSTER_OPERATION_UNSUPPORTED,
    `A cluster node does not serve '${operation}' yet; run it against a single-node engine`,
    { operation },
  )
}

function rejectWait(options: WriteOptions | undefined): void {
  if (options?.wait === true) unsupported('wait')
}

/**
 * Adapts a cluster node to the {@link Narsil} interface, so
 * `createServer` from `@delali/narsil/server` serves the cluster the way it
 * serves a single engine.
 *
 * Writes, updates, searches, suggestions, listings, counts, index creation,
 * index removal, analysis rebuilds, analysis changes, synonym sets, document reads, change capture, and the
 * document export of an index with change capture on route through the cluster.
 * Checkpointing, memory statistics, index opens, index closes, engine events,
 * and rerank adapter registration reach this node's local engine, because
 * each covers a per-node fact. This node reranks the searches that it
 * receives with the adapters registered on it. Every other operation fails with
 * `CLUSTER_OPERATION_UNSUPPORTED`, which the HTTP server answers with status
 * 501, so a caller learns the operation is missing rather than reading a
 * wrong answer. The HTTP server answers the index list, the index figures,
 * and the partition figures from the whole cluster. The adapter methods
 * `getStats`, `getPartitionStats`, and `listIndexes` still fail with
 * `CLUSTER_OPERATION_UNSUPPORTED`, because {@link Narsil} declares them
 * synchronous and a cluster answer needs a round trip, so call them on the
 * {@link ClusterNode} itself, where they are asynchronous.
 *
 * @param node - The cluster node the adapter serves.
 * @param options - How the forwarded operations are shaped, such as the
 * partition count and replication factor of created indexes.
 * @returns The node behind the {@link Narsil} interface.
 *
 * @public
 */
export function clusterNodeEngine(node: ClusterNode, options?: ClusterEngineOptions): Narsil {
  const engine: Narsil = {
    multiQuery: node.multiQuery.bind(node),
    open(indexName: string): Promise<void> {
      return node.open(indexName)
    },

    close(indexName: string): Promise<void> {
      return node.close(indexName)
    },

    async createIndex(name: string, config: IndexConfig): Promise<void> {
      return node.createIndex(name, config, options?.createIndex)
    },

    async insert(
      indexName: string,
      document: AnyDocument,
      docId?: string,
      insertOptions?: InsertOptions,
    ): Promise<string> {
      rejectWait(insertOptions)
      return node.insert(indexName, document, docId, insertOptions)
    },

    async insertBatch(indexName: string, documents: AnyDocument[], insertOptions?: InsertOptions) {
      rejectWait(insertOptions)
      return node.insertBatch(indexName, documents, insertOptions)
    },

    async remove(indexName: string, docId: string, options?: WriteOptions): Promise<void> {
      rejectWait(options)
      return node.remove(indexName, docId)
    },

    async removeBatch(indexName: string, docIds: string[], options?: WriteOptions) {
      rejectWait(options)
      return node.removeBatch(indexName, docIds)
    },

    async update(indexName: string, docId: string, document: AnyDocument, options?: WriteOptions): Promise<void> {
      rejectWait(options)
      return node.update(indexName, docId, document)
    },

    async updateBatch(
      indexName: string,
      updates: Array<{ docId: string; document: AnyDocument }>,
      options?: WriteOptions,
    ) {
      rejectWait(options)
      return node.updateBatch(indexName, updates)
    },

    async dropIndex(name: string): Promise<void> {
      return node.dropIndex(name)
    },

    async updateSynonyms(indexName: string, synonyms: SynonymRule[]): Promise<void> {
      return node.updateSynonyms(indexName, synonyms)
    },

    async updateBM25(indexName: string, bm25: BM25Params): Promise<void> {
      return node.updateBM25(indexName, bm25)
    },

    updateSync(indexName: string, setting: SyncSetting): Promise<void> {
      return node.updateSync(indexName, setting)
    },

    getSync(indexName: string): Promise<SyncStatus> {
      return node.getSync(indexName)
    },

    updateChanges: (indexName, setting) => node.updateChanges(indexName, setting),
    getChanges: indexName => node.getChanges(indexName),
    followChanges: (indexName, followOptions) => node.followChanges(indexName, followOptions),

    async getSynonyms(indexName: string): Promise<SynonymRule[]> {
      return node.getSynonyms(indexName)
    },

    async clear(indexName: string): Promise<void> {
      return node.clear(indexName)
    },

    async countDocuments(indexName: string): Promise<number> {
      return node.countDocuments(indexName)
    },

    async listDocuments<T = AnyDocument>(indexName: string, params?: ListParams) {
      return node.listDocuments<T>(indexName, params)
    },

    async suggest(indexName: string, params: SuggestParams) {
      return node.suggest(indexName, params)
    },

    async preflight(indexName: string, params: QueryParams) {
      return node.preflight(indexName, params)
    },

    async query<T = AnyDocument>(indexName: string, params: QueryParams) {
      return node.query<T>(indexName, params)
    },

    async get(indexName: string, docId: string, options?: GetOptions) {
      return node.get(indexName, docId, options)
    },

    async getMultiple(indexName: string, docIds: string[], options?: GetOptions) {
      return node.getMultiple(indexName, docIds, options)
    },

    async has(indexName: string, docId: string) {
      return node.has(indexName, docId)
    },

    async checkpoint(indexName: string): Promise<void> {
      return node.checkpoint(indexName)
    },

    async rebuildAnalysis(indexName: string): Promise<void> {
      return node.rebuildAnalysis(indexName)
    },

    async changeAnalysis(indexName, change) {
      return node.changeAnalysis(indexName, change)
    },

    async getMemoryStats() {
      return node.getMemoryStats()
    },

    on(event, handler) {
      node.on(event, handler)
    },

    registerRerankAdapter(name, adapter) {
      node.registerRerankAdapter(name, adapter)
    },

    off(event, handler) {
      node.off(event, handler)
    },

    async shutdown(): Promise<void> {
      return node.shutdown()
    },

    waitForWrites: () => unsupported('waitForWrites'),
    registerEmbeddingAdapter: () => unsupported('registerEmbeddingAdapter'),
    listIndexes: () => unsupported('listIndexes'),
    getStats: () => unsupported('getStats'),
    getPartitionStats: () => unsupported('getPartitionStats'),
    snapshot: () => unsupported('snapshot'),
    restore: () => unsupported('restore'),
    exportDocuments: indexName => node.exportDocuments(indexName),
    importDocumentExport: () => unsupported('importDocumentExport'),
    rebalance: (indexName: string, targetPartitionCount: number) => node.rebalance(indexName, targetPartitionCount),
    updatePartitionConfig: () => unsupported('updatePartitionConfig'),
    compactVectors: () => unsupported('compactVectors'),
    optimizeVectors: () => unsupported('optimizeVectors'),
    vectorMaintenanceStatus: () => unsupported('vectorMaintenanceStatus'),
  }
  bindEngineWriteBlock(engine, node)
  bindIndexReads(engine, {
    listIndexes: () => node.listIndexes(),
    getStats: indexName => node.getStats(indexName),
    getPartitionStats: indexName => node.getPartitionStats(indexName),
  })
  bindRerankWindowSource(engine, () => rerankWindowCapOf(node))
  const syncServing = syncServingSourceOf(node)
  if (syncServing !== undefined) bindSyncServing(engine, syncServing)
  const changesServing = changesServingSourceOf(node)
  if (changesServing !== undefined) bindChangesServing(engine, changesServing)
  const startShutdown = shutdownStartOf(node)
  if (startShutdown !== undefined) bindShutdownStart(engine, startShutdown)
  const suggestions = boundQuerySuggestionsOf(node)
  if (suggestions !== undefined) bindQuerySuggestions(engine, suggestions)
  return engine
}
