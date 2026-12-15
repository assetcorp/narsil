import type { QueryEmbeddings } from '../../engine/resolve-vector-text'
import type { GetOptions } from '../../types/reads'
import type { QueryResult } from '../../types/results'
import type { AnyDocument } from '../../types/schema'
import type { QueryParams } from '../../types/search'
import type { ClusterCoordinator } from '../coordinator/types'
import { changeClusterAnalysis } from './analysis-change/request'
import { replaceClusterBm25 } from './bm25-change'
import { clearCluster } from './clear'
import { awaitDropAcknowledgement, awaitTornDownCopy } from './drop-acknowledgement'
import { leftOutAPartition, readFollowingTheName, refuseHiddenGeneration, servingNameOf } from './generation-routing'
import type { ClusterLocalEngine } from './local-engine'
import type { ClusterOperationTracker } from './operation-tracker'
import type { ClusterSuggestionHooks } from './query-suggestions'
import {
  type ClusterReadDeps,
  countCluster,
  listCluster,
  listIndexesCluster,
  partitionStatsCluster,
  preflightCluster,
  queryCluster,
  readClusterDocuments,
  statsCluster,
  suggestCluster,
} from './reads'
import { rebuildClusterAnalysis } from './rebuild-analysis'
import { dropServedIndex } from './reshard/drop'
import type { RebalanceJob } from './reshard/request'
import { readClusterSynonyms, replaceClusterSynonyms } from './synonym-sets'

import type { ClusterNode, CreateIndexOptions } from './types'
import {
  routeCreateIndex,
  routeInsert,
  routeInsertBatch,
  routeRemove,
  routeRemoveBatch,
  routeUpdate,
  routeUpdateBatch,
  type WriteRoutingDeps,
} from './write-routing'

const DOCUMENT_PRESENCE: GetOptions = { document: false }

export type ClusterNodeOperations = Pick<
  ClusterNode,
  | 'createIndex'
  | 'insert'
  | 'insertBatch'
  | 'remove'
  | 'removeBatch'
  | 'update'
  | 'updateBatch'
  | 'dropIndex'
  | 'updateSynonyms'
  | 'getSynonyms'
  | 'updateBM25'
  | 'clear'
  | 'countDocuments'
  | 'listDocuments'
  | 'suggest'
  | 'preflight'
  | 'listIndexes'
  | 'rebuildAnalysis'
  | 'changeAnalysis'
  | 'rebalance'
  | 'getStats'
  | 'getPartitionStats'
  | 'checkpoint'
  | 'getMemoryStats'
  | 'on'
  | 'off'
  | 'query'
  | 'multiQuery'
  | 'get'
  | 'getMultiple'
  | 'has'
>

export interface ClusterNodeOperationDeps {
  trackOp: ClusterOperationTracker['track']
  transitionIndex: <T>(indexName: string, fn: () => Promise<T>) => Promise<T>
  servingName: (indexName: string) => Promise<string>
  requestRebalance: (indexName: string, targetPartitionCount: number) => Promise<RebalanceJob>
  waitForRebalance: (indexName: string, job: RebalanceJob) => Promise<void>
  guardShutdown: () => void
  readDeps: ClusterReadDeps
  writeDeps: WriteRoutingDeps
  engine: ClusterLocalEngine
  coordinator: ClusterCoordinator
  forgetIndex: (indexName: string) => void
  isOrphaned: (indexName: string) => boolean
  suggestionHooks: ClusterSuggestionHooks
}

export function createClusterNodeOperations(deps: ClusterNodeOperationDeps): ClusterNodeOperations {
  const { trackOp, readDeps, writeDeps, engine, coordinator } = deps

  function served<T>(indexName: string, fn: (servingName: string) => Promise<T>): Promise<T> {
    return trackOp(indexName, async () => fn(await deps.servingName(indexName)))
  }

  const names = {
    servingName: deps.servingName,
    liveServingName: (indexName: string) => servingNameOf(coordinator, indexName),
  }

  function read<T>(indexName: string, fn: (servingName: string) => Promise<T>): Promise<T> {
    return trackOp(indexName, () => readFollowingTheName(names, indexName, fn))
  }

  return {
    async createIndex(name, indexConfig, options?: CreateIndexOptions) {
      refuseHiddenGeneration(name)
      return trackOp(name, async () => {
        if (!deps.isOrphaned(name)) await awaitTornDownCopy(engine, coordinator, name)
        await deps.suggestionHooks.beforeCreate(name)
        await routeCreateIndex(name, indexConfig, options, coordinator, engine)
      })
    },

    async insert(indexName, document, docId?, options?) {
      return served(indexName, name => routeInsert(name, document, docId, writeDeps, options))
    },

    async insertBatch(indexName, documents, options?) {
      return served(indexName, name => routeInsertBatch(name, documents, writeDeps, options))
    },

    async remove(indexName, docId) {
      return served(indexName, name => routeRemove(name, docId, writeDeps))
    },

    async removeBatch(indexName, docIds) {
      return served(indexName, name => routeRemoveBatch(name, docIds, writeDeps))
    },

    async update(indexName, docId, document) {
      return served(indexName, name => routeUpdate(name, docId, document, writeDeps))
    },

    async updateBatch(indexName, updates) {
      return served(indexName, name => routeUpdateBatch(name, updates, writeDeps))
    },

    async dropIndex(name) {
      refuseHiddenGeneration(name)
      await deps.suggestionHooks.beforeDrop(name)
      await deps.transitionIndex(name, async () => {
        const dropped = await dropServedIndex(name, coordinator, engine)
        deps.forgetIndex(name)
        if (dropped !== null) {
          const acknowledgement = { config: readDeps.config, nodeId: readDeps.nodeId, engine, coordinator }
          await awaitDropAcknowledgement(acknowledgement, name, dropped.indexUuid)
        }
      })
      await deps.suggestionHooks.afterDrop(name)
    },

    async updateSynonyms(indexName, synonyms) {
      return trackOp(indexName, () =>
        replaceClusterSynonyms(
          { config: readDeps.config, nodeId: readDeps.nodeId, engine, coordinator },
          indexName,
          synonyms,
        ),
      )
    },

    async getSynonyms(indexName) {
      return trackOp(indexName, () => readClusterSynonyms(coordinator, indexName))
    },

    async updateBM25(indexName, bm25) {
      refuseHiddenGeneration(indexName)
      return trackOp(indexName, () => replaceClusterBm25(coordinator, readDeps.bm25View, indexName, bm25))
    },

    async clear(indexName) {
      return served(indexName, name => clearCluster(readDeps, writeDeps, name))
    },

    async countDocuments(indexName) {
      return read(indexName, name => countCluster(readDeps, name))
    },

    async listDocuments(indexName, params?) {
      return read(indexName, name => listCluster(readDeps, name, params ?? {}))
    },

    async suggest(indexName, params) {
      return read(indexName, name => suggestCluster(readDeps, name, params))
    },

    async preflight(indexName, params) {
      const cache: QueryEmbeddings | undefined = params.vector?.text === undefined ? undefined : new Map()
      return trackOp(indexName, outside =>
        readFollowingTheName(names, indexName, name =>
          preflightCluster(readDeps, name, params, indexName, outside, cache),
        ),
      )
    },

    async rebuildAnalysis(indexName) {
      return served(indexName, name =>
        rebuildClusterAnalysis({ nodeId: readDeps.nodeId, config: readDeps.config, engine }, name),
      )
    },

    async changeAnalysis(indexName, change) {
      refuseHiddenGeneration(indexName)
      return trackOp(indexName, async () =>
        changeClusterAnalysis({
          coordinator,
          view: readDeps.analysisView,
          guard: deps.guardShutdown,
          servingName: await deps.servingName(indexName),
          publicName: indexName,
          change,
        }),
      )
    },

    async rebalance(indexName, targetPartitionCount) {
      const job = await trackOp(indexName, () => deps.requestRebalance(indexName, targetPartitionCount))
      return trackOp(null, () => deps.waitForRebalance(indexName, job))
    },

    async listIndexes() {
      return trackOp(null, () => listIndexesCluster(readDeps))
    },

    async getStats(indexName) {
      return read(indexName, name => statsCluster(readDeps, name))
    },

    async getPartitionStats(indexName) {
      return read(indexName, name => partitionStatsCluster(readDeps, name))
    },

    async checkpoint(indexName) {
      return served(indexName, name => engine.checkpoint(name))
    },

    async getMemoryStats() {
      return trackOp(null, () => engine.getMemoryStats())
    },

    on(event, handler) {
      engine.on(event, handler)
    },

    off(event, handler) {
      engine.off(event, handler)
    },

    multiQuery: (async request => {
      const { clusterMultiQuery } = await import('./reads/multi-search')
      return clusterMultiQuery(deps, request, (index, query, cache, signal) =>
        trackOp(index, outside =>
          readFollowingTheName(
            names,
            index,
            name => queryCluster(readDeps, name, query, index, outside, cache, signal),
            answer => leftOutAPartition(answer.coverage),
          ),
        ),
      )
    }) as ClusterNode['multiQuery'],
    async query<T = AnyDocument>(indexName: string, params: QueryParams): Promise<QueryResult<T>> {
      const cache: QueryEmbeddings | undefined = params.vector?.text === undefined ? undefined : new Map()
      return trackOp(indexName, outside =>
        readFollowingTheName(
          names,
          indexName,
          name => queryCluster<T>(readDeps, name, params, indexName, outside, cache),
          answer => leftOutAPartition(answer.coverage),
        ),
      )
    },

    async get(indexName, docId, options) {
      return read(indexName, async name => (await readClusterDocuments(readDeps, name, [docId], options)).get(docId))
    },

    async getMultiple(indexName, docIds, options) {
      return read(indexName, name => readClusterDocuments(readDeps, name, docIds, options))
    },

    async has(indexName, docId) {
      return read(indexName, async name =>
        (await readClusterDocuments(readDeps, name, [docId], DOCUMENT_PRESENCE)).has(docId),
      )
    },
  }
}
