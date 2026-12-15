import { synonymModule } from '../../core/synonyms/registry'
import {
  buildHeldAnalysisChange,
  dropHeldAnalysisChange,
  heldAnalysisIsBuilt,
  holdsNamedSettings,
  releaseHeldAnalysisChange,
  stampAnalysisGeneration,
} from '../../engine/analysis-change'
import { applyStoredIndexBm25 } from '../../engine/bm25-update'
import { requireKnownConfig } from '../../engine/config-keys'
import { createEngineCore, type EngineCore } from '../../engine/core'
import { emitEngineEvent } from '../../engine/events'
import { createEngineIndex } from '../../engine/index-lifecycle'
import { startEngineCore } from '../../engine/lifecycle'
import type { IndexWriteAnalysis } from '../../engine/memory/document-bound'
import { createDocumentTableGrowth } from '../../engine/memory/document-tables'
import { vectorGrowthBytesOf, writeAnalysisOf } from '../../engine/memory/write-analysis'
import { importOptionalReads } from '../../engine/optional-reads-code'
import { resolveRunnableConfig } from '../../engine/startup-checks'
import { adoptIndexEpochStates } from '../../engine/sync/adopt'
import type { EpochStates } from '../../engine/sync/operations'
import type { Narsil } from '../../narsil'
import { createNarsilFromCore } from '../../narsil'
import {
  type PartitionQueryStats,
  type QueryStatsRequestScope,
  runEngineListDocuments,
  runEnginePreflight,
  runEngineQuery,
  runEngineQueryStats,
  runEngineSuggest,
} from '../../narsil/reads'
import { persistedPosition, restartPartitionLog } from '../../persistence/durability/partition-log'
import type { SyncStorage } from '../../persistence/durability/sync/storage'
import type {
  CommitDeferral,
  EntryNumbering,
  HistoryStorage,
  PartitionFailureHandler,
  PartitionLogPosition,
} from '../../persistence/durability/types'
import { loadMessagePack } from '../../serialization/msgpack-code'
import type { EmbeddingAdapter, RerankAdapter } from '../../types/adapters'
import type { ByteSource } from '../../types/byte-source'
import type { NarsilConfig } from '../../types/config'
import type { NarsilEventMap } from '../../types/events'
import type { GlobalStatistics, NamedAnalysisSettings, PendingAnalysisMetadata } from '../../types/internal'
import type { ListResult, PartitionStatsResult, PreflightResult, QueryResult, SuggestResult } from '../../types/results'
import type { AnyDocument, BM25Params, IndexConfig } from '../../types/schema'
import type { ListParams, QueryParams, SuggestParams } from '../../types/search'
import type { SynonymRule } from '../../types/synonyms'
import type { ReplicationLogEntry } from '../replication/types'
import { type BackupPartitionSource, openBackupPartitionSource } from './backup-partition-source'
import { emptyPartitionCopy, reloadPartitionCopy } from './copy-reset'
import { createHeldPartitionRecord } from './held-partitions'
import {
  type AppliedReplicationEntries,
  applyLocalReplicationEntries,
  applyLocalReplicationEntry,
} from './local-replication'
import { archiveReplicationPartition, type PartitionArchive, restoreReplicationPartition } from './partition-archive'
import { type DocumentSnapshot, snapshotRankedDocuments } from './search-contexts/snapshots'
import { createAdmittingRecorder, type WriteAdmission } from './write-admission'
import { type ClusterWriteRecords, createClusterWriteRecords } from './write-records/keeper'

const NO_VECTOR_FIELDS: ReadonlySet<string> = new Set()

export interface ClusterLocalEngine extends Narsil {
  readonly writeRecords: ClusterWriteRecords
  createIndexWithUuid(name: string, config: IndexConfig, indexUuid?: string): Promise<void>
  acquireIndexForReplication(indexName: string): Promise<() => void>
  indexUuidOf(indexName: string): string | null | undefined
  stampIndexUuid(indexName: string, indexUuid: string): Promise<void>
  applyStoredSynonyms(indexName: string, load: () => Promise<readonly SynonymRule[] | null>): Promise<boolean>
  applyStoredBm25(indexName: string, load: () => { bm25: BM25Params | undefined } | null): Promise<boolean>
  adoptEpochStates(indexName: string, states: EpochStates): Promise<boolean>
  syncStorage(): SyncStorage | null
  historyStorage(): HistoryStorage | null
  emitEvent<E extends keyof NarsilEventMap>(name: E, payload: NarsilEventMap[E]): number
  analysisGenerationOf(indexName: string): number | undefined
  pendingAnalysisGenerationOf(indexName: string): number | null
  buildHeldAnalysis(indexName: string, pending: PendingAnalysisMetadata): Promise<void>
  heldAnalysisIsBuilt(indexName: string, generation: number): boolean
  releaseHeldAnalysis(indexName: string, generation: number): Promise<void>
  dropHeldAnalysis(indexName: string): Promise<void>
  holdsAnalysisSettings(indexName: string, settings: NamedAnalysisSettings): boolean
  stampAnalysisGeneration(indexName: string, generation: number): Promise<void>
  highestPersistedSeqNoOf(indexName: string, partitionId: number): number
  persistedPositionOf(indexName: string, partitionId: number): PartitionLogPosition
  numberEntriesWith(numbering: EntryNumbering, defersCommit?: CommitDeferral): void
  commitPartitionLog(indexName: string, partitionId: number): Promise<void>
  admitWritesWith(admission: WriteAdmission): void
  writeAnalysisOf(indexName: string): IndexWriteAnalysis | null
  vectorFieldPathsOf(indexName: string): ReadonlySet<string>
  vectorGrowthBytesOf(indexName: string, documents: number): number
  documentTableGrowthBytesOf(indexName: string, documents: number, pendingDocuments: number): number
  restartLocalLog(indexName: string, partitionId: number, position: PartitionLogPosition): Promise<void>
  isolateCopyFailures(onFailed: PartitionFailureHandler): void
  emptyPartitionCopy(indexName: string, indexUuid: string | null, partitionId: number): Promise<boolean>
  reloadPartitionCopy(indexName: string, indexUuid: string | null, partitionId: number): Promise<boolean>
  heldPartitionsOf(indexName: string): number[] | undefined
  recordHeldPartition(indexName: string, partitionId: number): Promise<void>
  forgetHeldPartition(indexName: string, partitionId: number): Promise<void>
  applyReplicationEntry(entry: ReplicationLogEntry): Promise<void>
  applyReplicationEntries(entries: readonly ReplicationLogEntry[]): Promise<AppliedReplicationEntries>
  openBackupPartition(indexName: string, partitionId: number): Promise<BackupPartitionSource>
  archiveReplicationPartition(
    indexName: string,
    partitionId: number,
    lastSeqNo: () => number,
  ): Promise<PartitionArchive>
  restoreReplicationPartition(
    indexName: string,
    partitionId: number,
    source: ByteSource,
    config: IndexConfig,
    partitionCount: number,
  ): Promise<void>
  queryPartitions<T = AnyDocument>(
    indexName: string,
    params: QueryParams,
    partitionIds: number[],
    globalStats?: GlobalStatistics,
    rescoreWindow?: number,
    snapshots?: Map<string, DocumentSnapshot>,
    indexBm25?: BM25Params,
    indexUuid?: string | null,
  ): Promise<QueryResult<T>>
  preflightPartitions(
    indexName: string,
    params: QueryParams,
    partitionIds: number[],
    indexBm25?: BM25Params,
    indexUuid?: string | null,
  ): Promise<PreflightResult>
  suggestPartitions(indexName: string, params: SuggestParams, partitionIds: number[]): Promise<SuggestResult>
  listPartitions<T = AnyDocument>(indexName: string, params: ListParams, partitionIds: number[]): Promise<ListResult<T>>
  collectQueryStats(
    indexName: string,
    terms: string[],
    partitionIds: number[],
    scope?: QueryStatsRequestScope,
  ): Promise<PartitionQueryStats>
  partitionStatsForRead(indexName: string): Promise<PartitionStatsForRead>
}

export interface PartitionStatsForRead {
  partitions: PartitionStatsResult[]
  vectorSavedBytes: number | undefined
}

/**
 * Builds the engine one cluster node uses for its local partitions.
 *
 * @param config - Settings for this node's engine.
 * @param hooks - Node-local callbacks the engine runs after an index reopens, after it closes, and after this node
 * drops its copy of an index.
 * @returns The local engine, including partition-scoped cluster operations.
 */
export async function createClusterLocalEngine(
  config?: NarsilConfig,
  hooks?: {
    onIndexOpen?(indexName: string): void | Promise<void>
    onIndexClose?(indexName: string): void | Promise<void>
    onIndexDrop?(indexName: string): void
  },
): Promise<ClusterLocalEngine> {
  requireKnownConfig(config)
  await Promise.all([importOptionalReads(), loadMessagePack()])
  const runnableConfig = await resolveRunnableConfig(config)
  const writeRecords = createClusterWriteRecords()
  const core = await createEngineCore(
    runnableConfig,
    {
      ...hooks,
      onIndexClose: indexName => {
        writeRecords.dropIndex(indexName)
        return hooks?.onIndexClose?.(indexName)
      },
    },
    'partition',
  )
  core.durability?.manager.keepWriteRecordsWith?.(writeRecords)
  await startEngineCore(core, runnableConfig)
  core.orchestrator.shareMainThread()
  const engine = createNarsilFromCore(core, runnableConfig)
  const heldPartitions = createHeldPartitionRecord(core)
  const dropIndex = engine.dropIndex.bind(engine)
  const restore = engine.restore.bind(engine)
  const shutdown = engine.shutdown.bind(engine)
  let stopping: Promise<void> | undefined

  async function stop() {
    const remote = new Set<EmbeddingAdapter | RerankAdapter>(core.embeddingAdapters.values())
    if (runnableConfig?.embedding) remote.add(runnableConfig.embedding)
    for (const adapter of core.rerankAdapters.values()) remote.delete(adapter)
    for (const entry of core.indexRegistry.values()) {
      if (entry.embeddingAdapter) remote.delete(entry.embeddingAdapter)
    }
    try {
      await shutdown()
    } finally {
      for (const adapter of remote) {
        try {
          if (adapter.shutdown) await adapter.shutdown()
        } catch {}
      }
    }
  }

  return Object.assign(engine, {
    shutdown: () => (stopping ??= Promise.resolve().then(stop)),
    writeRecords,
    createIndex: async (name: string, indexConfig: IndexConfig) => {
      await createEngineIndex(core, runnableConfig, name, indexConfig, { adapterBinding: 'deferred' })
      writeRecords.dropIndex(name)
    },
    createIndexWithUuid: async (name: string, indexConfig: IndexConfig, indexUuid?: string) => {
      await createEngineIndex(core, runnableConfig, name, indexConfig, { indexUuid })
      writeRecords.dropIndex(name)
    },
    dropIndex: async (name: string) => {
      await dropIndex(name)
      writeRecords.dropIndex(name)
      hooks?.onIndexDrop?.(name)
    },
    restore: async (name: string, data: ByteSource) => {
      try {
        await restore(name, data)
      } finally {
        writeRecords.dropIndex(name)
      }
    },
    acquireIndexForReplication: (indexName: string) => core.indexState.acquire(indexName, false),
    indexUuidOf: (indexName: string) => core.indexRegistry.get(indexName)?.indexUuid,
    stampIndexUuid: (indexName: string, indexUuid: string) => stampIndexUuid(core, indexName, indexUuid),
    applyStoredSynonyms: (indexName: string, load: () => Promise<readonly SynonymRule[] | null>) =>
      synonymModule().applyLoaded(core, indexName, load),
    applyStoredBm25: (indexName: string, load: () => { bm25: BM25Params | undefined } | null) =>
      applyStoredIndexBm25(core, indexName, load),
    adoptEpochStates: (indexName: string, states: EpochStates) => adoptIndexEpochStates(core, indexName, states),
    syncStorage: () => core.durability?.manager.syncStorage?.() ?? null,
    historyStorage: () => core.durability?.manager.historyStorage?.() ?? null,
    emitEvent: <E extends keyof NarsilEventMap>(name: E, payload: NarsilEventMap[E]) =>
      emitEngineEvent(core.eventHandlers, name, payload),
    analysisGenerationOf: (indexName: string) => core.indexRegistry.get(indexName)?.analysisGeneration,
    pendingAnalysisGenerationOf: (indexName: string) =>
      core.indexRegistry.get(indexName)?.pendingAnalysis?.generation ?? null,
    buildHeldAnalysis: (indexName: string, pending: PendingAnalysisMetadata) =>
      buildHeldAnalysisChange(core, indexName, pending),
    heldAnalysisIsBuilt: (indexName: string, generation: number) => heldAnalysisIsBuilt(core, indexName, generation),
    releaseHeldAnalysis: (indexName: string, generation: number) =>
      releaseHeldAnalysisChange(core, indexName, generation),
    dropHeldAnalysis: (indexName: string) => dropHeldAnalysisChange(core, indexName),
    holdsAnalysisSettings: (indexName: string, settings: NamedAnalysisSettings) =>
      holdsNamedSettings(core.requireIndex(indexName), settings),
    stampAnalysisGeneration: (indexName: string, generation: number) =>
      stampAnalysisGeneration(core, indexName, generation),
    highestPersistedSeqNoOf: (indexName: string, partitionId: number) =>
      core.durability?.manager.highestPersistedSeqNo(indexName, partitionId) ?? 0,
    persistedPositionOf: (indexName: string, partitionId: number) => persistedPositionOf(core, indexName, partitionId),
    numberEntriesWith: (numbering: EntryNumbering, defersCommit?: CommitDeferral) =>
      core.durability?.manager.numberEntriesWith?.(numbering, defersCommit),
    commitPartitionLog: async (indexName: string, partitionId: number) => {
      await core.durability?.manager.commitPartition?.(indexName, partitionId)
    },
    admitWritesWith: (admission: WriteAdmission) => {
      core.mutationCtx.durability = createAdmittingRecorder(core, admission, core.mutationCtx.durability)
    },
    writeAnalysisOf: (indexName: string) => writeAnalysisOf(core, indexName),
    vectorFieldPathsOf: (indexName: string) => core.indexRegistry.get(indexName)?.vectorFieldPaths ?? NO_VECTOR_FIELDS,
    vectorGrowthBytesOf: (indexName: string, documents: number) => vectorGrowthBytesOf(core, indexName, documents),
    documentTableGrowthBytesOf: createDocumentTableGrowth(core, (indexName, visit) =>
      writeRecords.visitTableSizes(indexName, visit),
    ),
    restartLocalLog: (indexName: string, partitionId: number, position: PartitionLogPosition) =>
      restartLocalLog(core, indexName, partitionId, position),
    isolateCopyFailures: (onFailed: PartitionFailureHandler) =>
      core.durability?.manager.isolatePartitionFailures?.(onFailed),
    emptyPartitionCopy: (indexName: string, indexUuid: string | null, partitionId: number) =>
      emptyPartitionCopy(core, indexName, indexUuid, partitionId, writeRecords),
    reloadPartitionCopy: (indexName: string, indexUuid: string | null, partitionId: number) =>
      reloadPartitionCopy(core, indexName, indexUuid, partitionId, writeRecords),
    heldPartitionsOf: (indexName: string) => heldPartitions.held(indexName),
    recordHeldPartition: (indexName: string, partitionId: number) => heldPartitions.record(indexName, partitionId),
    forgetHeldPartition: (indexName: string, partitionId: number) => heldPartitions.forget(indexName, partitionId),
    applyReplicationEntry: (entry: ReplicationLogEntry) => applyLocalReplicationEntry(core, entry, writeRecords),
    applyReplicationEntries: (entries: readonly ReplicationLogEntry[]) =>
      applyLocalReplicationEntries(core, entries, writeRecords),
    openBackupPartition: (indexName: string, partitionId: number) =>
      openBackupPartitionSource(core, indexName, partitionId),
    archiveReplicationPartition: (indexName: string, partitionId: number, lastSeqNo: () => number) =>
      archiveReplicationPartition(core, indexName, partitionId, lastSeqNo, writeRecords),
    restoreReplicationPartition: (
      indexName: string,
      partitionId: number,
      source: ByteSource,
      indexConfig: IndexConfig,
      partitionCount: number,
    ) =>
      restoreReplicationPartition(core, engine, indexName, partitionId, source, {
        config: indexConfig,
        partitionCount,
        writeRecords,
      }),
    queryPartitions: <T = AnyDocument>(
      indexName: string,
      params: QueryParams,
      partitionIds: number[],
      globalStats?: GlobalStatistics,
      rescoreWindow?: number,
      snapshots?: Map<string, DocumentSnapshot>,
      indexBm25?: BM25Params,
      indexUuid?: string | null,
    ) =>
      runEngineQuery<T>(core, indexName, params, {
        partitionIds,
        globalStats,
        rescoreWindow,
        indexBm25,
        indexUuid,
        onRanked:
          snapshots === undefined
            ? undefined
            : (manager, result) => snapshotRankedDocuments(manager, result, snapshots),
      }),
    preflightPartitions: (
      indexName: string,
      params: QueryParams,
      partitionIds: number[],
      indexBm25?: BM25Params,
      indexUuid?: string | null,
    ) => runEnginePreflight(core, indexName, params, { partitionIds, indexBm25, indexUuid }),
    suggestPartitions: (indexName: string, params: SuggestParams, partitionIds: number[]) =>
      runEngineSuggest(core, indexName, params, partitionIds),
    listPartitions: <T = AnyDocument>(indexName: string, params: ListParams, partitionIds: number[]) =>
      runEngineListDocuments<T>(core, indexName, params, partitionIds),
    collectQueryStats: (indexName: string, terms: string[], partitionIds: number[], scope?: QueryStatsRequestScope) =>
      runEngineQueryStats(core, indexName, terms, partitionIds, scope),
    partitionStatsForRead: async (indexName: string) => {
      const release = await core.indexState.acquire(indexName)
      try {
        const stats = core.requireManager(indexName).getPartitionStats()
        const durable = core.durability?.manager
        durable?.addStoredSizes(indexName, stats)
        return {
          partitions: stats,
          vectorSavedBytes: durable?.vectorSavedBytes?.(indexName),
        }
      } finally {
        release()
      }
    },
  })
}

function persistedPositionOf(core: EngineCore, indexName: string, partitionId: number): PartitionLogPosition {
  const durable = core.durability?.manager
  if (durable === undefined) return { seqNo: 0, primaryTerm: 0 }
  return persistedPosition(durable, indexName, partitionId)
}

async function restartLocalLog(
  core: EngineCore,
  indexName: string,
  partitionId: number,
  position: PartitionLogPosition,
): Promise<void> {
  const durable = core.durability?.manager
  if (durable === undefined) return
  const release = await core.indexState.acquire(indexName, false)
  try {
    await restartPartitionLog(durable, indexName, partitionId, position)
  } finally {
    release()
  }
}

async function stampIndexUuid(core: EngineCore, indexName: string, indexUuid: string): Promise<void> {
  const entry = core.indexRegistry.get(indexName)
  if (entry === undefined || entry.indexUuid === indexUuid) {
    return
  }
  core.indexRegistry.set(indexName, { ...entry, indexUuid })
  if (core.durability !== null) {
    await core.durability.manager.persistMetadata(indexName)
  }
}
