import type { SearchPatternWork } from '../../core/pattern-index/work-meter'
import type { FanOutResult } from '../../partitioning/fan-out'
import type { EmbeddingAdapter } from '../../types/adapters'
import type { MainCopyQueries, NarsilConfig } from '../../types/config'
import type { GlobalStatistics } from '../../types/internal'
import type { LanguageModule } from '../../types/language'
import type { MemoryStats, WorkerCopyReport } from '../../types/memory'
import type { BM25Params, IndexConfig } from '../../types/schema'
import type { QueryParams } from '../../types/search'
import type { SharedVectorFieldHandles } from '../../vector/shared-field/types'
import type { VectorWorkerCopyPolicy } from '../../vector/vector-index/shared'
import type { DirectExecutorExtensions } from '../../workers/direct-executor'
import type { Executor } from '../../workers/executor'
import type { WorkerPool } from '../../workers/pool'
import type { DiskAdoptionAction, WorkerAction, WorkerHitReads } from '../../workers/protocol'
import type { BuiltSegment, SegmentBuildRequest } from './segments'

export type PublicationGrowth = 'liveTail' | 'segments' | 'none'

export interface RequestThreadListener {
  onWorkerReady(workerId: number, executor: Executor): Promise<void>
  onLongQueryWorkerReady(workerId: number, executor: Executor): Promise<void>
  onWorkerGone(workerId: number): void
}

export interface IdleMergeTimer {
  timer: ReturnType<typeof setTimeout>
  dueAt: number
}

export interface WorkerOrchestrator {
  scaleOutReadyIndexes(): Promise<void>
  scaleOutBeforeBatch(indexName: string, incomingCount: number): Promise<void>
  replicateToWorkers(action: WorkerAction): Promise<void>
  publishToWorkers(action: WorkerAction): Promise<void> | undefined
  settlePublications(indexName: string, growth?: PublicationGrowth): Promise<void> | undefined
  awaitReplication(indexName?: string): Promise<void>
  queueDiskAdoption(action: DiskAdoptionAction): void
  awaitWrites(indexName: string): Promise<void>
  awaitCompactions(): Promise<void>
  openIndex(indexName: string): Promise<void>
  closeIndex(indexName: string): Promise<void>
  isIndexBusy(indexName: string): boolean
  buildSegments(requests: SegmentBuildRequest[]): Promise<BuiltSegment[] | null>
  segmentBuildConcurrency(indexName: string): number
  searchViaWorker(
    indexName: string,
    params: QueryParams,
    globalStats: GlobalStatistics | undefined,
    partitionIds: number[] | undefined,
    patternWork: SearchPatternWork,
    bm25: BM25Params | undefined,
    reads?: WorkerHitReads,
  ): Promise<FanOutResult | null>
  searchMergedViaWorker: WorkerOrchestrator['searchViaWorker']
  hasWorkerPool(): boolean
  mainCopyQueries(): MainCopyQueries
  shareMainThread(): void
  serveRequestsOnWorkers(listener: RequestThreadListener): Promise<number>
  requestThreadCount(): number
  copyIdleTimeoutMs(): number
  stopRequestThreads(): void
  desyncIndex(indexName: string): boolean
  releaseIndexCopies(indexName: string): Promise<boolean>
  endCopyRelease(indexName: string, reloads: boolean): Promise<void>
  resyncIndex(indexName: string, wasScaledOut: boolean): Promise<void>
  noteAccess(indexName: string): void
  workerCopies(): WorkerCopyReport[]
  getWorkerMemoryStats(): Promise<MemoryStats['workers']>
  shutdown(): Promise<void>
}

export interface WorkerOrchestratorCallbacks {
  onCopiesLoaded?: (workerCount: number, reason: string) => void
  onCopyLoadFailure?: (reason: string, error: Error, retryable: boolean) => void
  onWorkerCrash?: (workerId: number, indexNames: string[], error: Error) => void
  shouldDeferCopies?: () => boolean
  isAnalysisStale?: (indexName: string) => boolean
}

export type IndexRegistry = Map<
  string,
  {
    config: IndexConfig
    language: LanguageModule
    embeddingAdapter: EmbeddingAdapter | null
    synonyms: Uint8Array | null
    vectorFieldPaths: Set<string>
  }
>

export interface ReplicationRun {
  done: Promise<void>
  older: ReplicationRun | undefined
  newer: ReplicationRun | undefined
}

export interface ReplicationQueue {
  tail: Promise<void>
  oldestRun: ReplicationRun | undefined
  newestRun: ReplicationRun | undefined
  runsInFlight: number
  pendingActions: number
  pendingDocuments: number
  drainWaiters: Array<() => void>
}

export interface CopyLoadBufferHold {
  yieldedAt: number
  documents: number
  waiting: Array<() => void>
}

export interface SegmentLedgerEntry {
  segmentId: string
  documentCount: number
}

export type CopyTransitionKind = 'load' | 'reload' | 'drop'

export interface CopyTransition {
  readonly kind: CopyTransitionKind
  readonly done: Promise<void>
}

export interface CopyReleaseHold {
  holders: number
  reloads: boolean
}

export interface OrchestratorState {
  readonly config: NarsilConfig | undefined
  readonly executor: Executor & DirectExecutorExtensions
  readonly indexRegistry: IndexRegistry
  readonly callbacks: WorkerOrchestratorCallbacks | undefined
  readonly vectorCopyPolicy: VectorWorkerCopyPolicy | undefined
  readonly workersEnabled: boolean
  keywordWorkerCount: number
  longQueryWorkerCount: number
  requestThreads: RequestThreadListener | null
  readonly copyThreshold: number
  readonly copyIdleTimeoutMs: number
  readonly bootstrapModule: string | undefined
  readonly reportedIneligible: Set<string>
  readonly scaledOutIndexes: Set<string>
  readonly desyncedIndexes: Set<string>
  readonly copyReleaseHolds: Map<string, CopyReleaseHold>
  readonly copyLoadBuffers: Map<string, WorkerAction[]>
  readonly copyLoadBufferHolds: WeakMap<WorkerAction[], CopyLoadBufferHold>
  readonly copyTransitions: Map<string, CopyTransition>
  readonly droppedCopies: Map<string, string>
  readonly lastAccessAt: Map<string, number>
  readonly copyReloadCounts: Map<string, number>
  readonly replicationQueues: Map<string, ReplicationQueue>
  readonly segmentLedger: Map<string, Map<number, SegmentLedgerEntry[]>>
  readonly compactionsInFlight: Map<string, Promise<void>>
  readonly idleMergeTimers: Map<string, IdleMergeTimer>
  /** This maps the handle each vector field went to the request threads under to the handles they opened. */
  readonly sharedVectorFields: Map<string, SharedVectorFieldHandles>
  readonly publishedVectorStores: Set<string>
  workerPool: WorkerPool | null
  /** This settles once every thread of every retired pool has exited, and a new pool starts only after it. */
  retiredThreadsGone: Promise<void>
  /** This settles once the engine starts shutting down, so that a pool start stops waiting for a thread to exit. */
  readonly shutdownStarted: Promise<void>
  readonly announceShutdown: () => void
  poolStart: Promise<WorkerPool> | null
  poolRetryAt: number
  poolRetryDelayMs: number
  poolRepair: Promise<void> | null
  threadsLeftRunning: number
  readonly maxThreadsLeftRunning: number
  mainCopyTurnTaken: boolean
  mainCopyQueries: MainCopyQueries | undefined
  repairTimer: ReturnType<typeof setTimeout> | null
  scaleOutBlocked: boolean
  shuttingDown: boolean
  idleSweep: ReturnType<typeof setInterval> | null
}
