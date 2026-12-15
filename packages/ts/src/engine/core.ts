import { createMemoryWriteBlock } from '#platform/memory-write-block'
import { ARRAY_POSITION_GAP } from '../core/constants'
import { generateId } from '../core/id-generator'
import { DEFAULT_PATTERN_WORK_CAP } from '../core/pattern-index/constants'
import { ErrorCodes, NarsilError } from '../errors'
import { loadRestoreQueue } from '../narsil/restore-queue-code'
import type { PartitionManager } from '../partitioning/manager'
import type { CapacityScope } from '../partitioning/manager/capacity'
import { createPartitionRouter, type PartitionRouter } from '../partitioning/router'
import type { BufferedMutation, createWriteAheadQueue, QueuedWrite } from '../partitioning/write-ahead-queue'
import { loadStorageCode } from '../persistence/storage-code'
import { createPluginRegistry, type PluginRegistry } from '../plugins/registry'
import { DEFAULT_MAX_RERANK_WINDOW, DEFAULT_RERANK_TIMEOUT_MS } from '../rerank/constants'
import { validateRerankAdapter } from '../rerank/registry'
import type { RerankSettings } from '../rerank/settings'
import { validateAdapterDimensions, validateRegisteredAdapter } from '../schema/embedding-validator'
import type { EmbeddingAdapter, RerankAdapter } from '../types/adapters'
import type { NarsilConfig } from '../types/config'
import type { IndexMetadata } from '../types/internal'
import type { VectorWorkerCopyPolicy } from '../vector/vector-index/shared'
import { createDirectExecutor, type DirectExecutorExtensions, type IndexReplacement } from '../workers/direct-executor'
import type { Executor } from '../workers/executor'
import { resolveWorkerCount, splitWorkerBudget } from '../workers/worker-count'
import { type AnalysisRebuildCoordinator, wireAnalysisRebuild } from './analysis-rebuild'
import { loadDurabilityConfig } from './durability-config-code'
import type { DurabilityIntegration } from './durability-integration'
import { emitEngineEvent, eventHandlersOf } from './events'
import type { HeapPressureNotifier } from './heap-pressure'
import { IndexRegistry } from './index-registry'
import type { IndexStateCoordinator } from './index-state'
import { type EngineCoreHooks, wireIndexState } from './index-state-wiring'
import type { InvalidationIntegration } from './invalidation'
import type { MutationContext } from './mutations'
import { type NotifierWiring, wireHeapPressureNotifier, wireWatermarkNotifier } from './notifiers'
import { loadOptionalWrites } from './optional-writes-code'
import type { WorkerOrchestrator } from './orchestration'
import { createWorkerOrchestrator, workersEnabledByDefault } from './orchestration/loader'
import { loadRerankRuntime } from './query/fixed-depth-code'
import type { RebalanceContext } from './rebalance-executor'
import type { IndexRegistryEntry } from './registry-entry'
import { setsWorkerLiveness, validateWorkerConfig } from './validation'
import type { WatermarkNotifier } from './watermark'
import { loadWorkerCopies } from './worker-copies-code'
import { emitWriteEventAfter } from './write-events'

export type { DurableAnalysis, IndexRegistryEntry } from './registry-entry'

export type EventHandler = (payload: unknown) => void

export interface EngineCore {
  readonly executor: Executor & DirectExecutorExtensions & IndexReplacement
  readonly pluginRegistry: PluginRegistry
  readonly durability: DurabilityIntegration | null
  /** This reads true where the engine writes checkpoints to a filesystem directory, which a vector field kept on disk needs. */
  readonly filesystemDurability: boolean
  readonly invalidation: InvalidationIntegration | null
  readonly idGenerator: () => string
  readonly indexRegistry: Map<string, IndexRegistryEntry>
  readonly embeddingAdapters: Map<string, EmbeddingAdapter>
  readonly restoringBindings: Map<string, IndexRegistryEntry>
  readonly rerankAdapters: Map<string, RerankAdapter>
  readonly rerankSettings: RerankSettings
  readonly eventHandlers: Map<string, Set<EventHandler>>
  readonly shutdownState: { isShutdown: boolean }
  readonly abortController: AbortController
  readonly orchestrator: WorkerOrchestrator
  readonly rebalanceRouter: PartitionRouter
  readonly rebalancingIndexes: Set<string>
  readonly restoresInFlight: Map<string, Promise<void>>
  readonly waqMap: Map<string, ReturnType<typeof createWriteAheadQueue>>
  readonly guardShutdown: () => void
  readonly requireIndex: (indexName: string) => IndexRegistryEntry
  readonly requireManager: (indexName: string) => PartitionManager
  readonly bufferIfRebalancing: (indexName: string, entry: BufferedMutation) => QueuedWrite | undefined
  readonly watermarkNotifier: WatermarkNotifier
  readonly heapPressureNotifier: HeapPressureNotifier
  readonly analysisRebuild: AnalysisRebuildCoordinator
  readonly indexState: IndexStateCoordinator
  readonly mutationCtx: MutationContext
  readonly rebalanceCtx: RebalanceContext
  readonly patternWorkCap: number
  querySuggestionHooks?: QuerySuggestionHooks
}

export interface QuerySuggestionHooks {
  beforeCreate(indexName: string): Promise<void>
  beforeDrop(indexName: string): Promise<void>
  afterDrop(indexName: string): Promise<void>
  shutdown(): Promise<void>
}

export async function createEngineCore(
  config?: NarsilConfig,
  hooks?: EngineCoreHooks,
  capacityScope: CapacityScope = 'index',
): Promise<EngineCore> {
  validateWorkerConfig(config?.workers, config?.lifecycle)
  if (setsWorkerLiveness(config?.workers)) (await loadWorkerCopies()).validateWorkerLiveness(config.workers)
  const rerankSettings: RerankSettings =
    config?.rerankTimeout === undefined && config?.maxRerankWindow === undefined
      ? { timeoutMs: DEFAULT_RERANK_TIMEOUT_MS, maxWindow: DEFAULT_MAX_RERANK_WINDOW }
      : (await loadRerankRuntime()).resolveRerankSettings(config)
  const eventHandlers = eventHandlersOf(config?.events)
  const vectorWorkerCount = splitWorkerBudget(resolveWorkerCount(config?.workers?.count)).vector
  const vectorCopyPolicy: VectorWorkerCopyPolicy = {
    enabled: (config?.workers?.enabled ?? workersEnabledByDefault()) && vectorWorkerCount > 0,
    count: vectorWorkerCount,
  }
  const durabilityTier =
    config !== undefined && (config.durability || config.persistence !== undefined)
      ? (await loadDurabilityConfig()).resolveDurabilityTier(config)
      : null
  if (config?.lifecycle !== undefined && durabilityTier === null) {
    throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Index lifecycle settings require durability')
  }
  const durabilityWiring =
    durabilityTier === null ? null : (await Promise.all([loadStorageCode(), loadOptionalWrites()]))[0]
  const filesystemDurability = durabilityTier?.kind === 'wal' && durabilityTier.indexedDB === undefined
  const executor: Executor & DirectExecutorExtensions & IndexReplacement = createDirectExecutor({
    vectorWorkerCopies: vectorCopyPolicy,
    vectorStorage: filesystemDurability ? 'disk' : 'memory',
    onVectorGraphRepaired: indexName => void durability?.manager.checkpointAfterInFlight(indexName),
  })

  const pluginRegistry: PluginRegistry = createPluginRegistry()
  if (config?.plugins) {
    for (const plugin of config.plugins) pluginRegistry.register(plugin)
  }

  const idGenerator = config?.idGenerator ?? generateId
  if (config?.embedding !== undefined) validateAdapterDimensions(config.embedding)
  const embeddingAdapters = new Map<string, EmbeddingAdapter>()
  const indexRegistry = new IndexRegistry(embeddingAdapters)
  for (const [name, adapter] of Object.entries(config?.embeddingAdapters ?? {})) {
    validateRegisteredAdapter(name, adapter)
    embeddingAdapters.set(name, adapter)
  }
  const rerankAdapters = new Map<string, RerankAdapter>()
  for (const [name, adapter] of Object.entries(config?.rerankAdapters ?? {})) {
    validateRerankAdapter(name, adapter)
    rerankAdapters.set(name, adapter)
  }
  const shutdownState = { isShutdown: false }
  const abortController = new AbortController()
  const rebalancingIndexes = new Set<string>()

  const orchestrator = await createWorkerOrchestrator(
    config,
    executor,
    indexRegistry,
    {
      shouldDeferCopies() {
        return rebalancingIndexes.size > 0
      },
      isAnalysisStale(indexName) {
        return analysisRebuild.isStale(indexName)
      },
      onCopiesLoaded(workerCount, reason) {
        emitEngineEvent(eventHandlers, 'workerPromote', { workerCount, reason })
        void Promise.resolve(pluginRegistry.runHook('onWorkerPromote', { workerCount, reason })).catch(
          (err: unknown) => {
            console.warn('onWorkerPromote plugin hook failed:', err instanceof Error ? err.message : String(err))
          },
        )
      },
      onCopyLoadFailure(reason, error, retryable) {
        if (emitEngineEvent(eventHandlers, 'workerPromoteFailure', { reason, error, retryable }) === 0) {
          console.warn(`Loading worker copies failed (${reason}):`, error)
        }
      },
      onWorkerCrash(workerId, indexNames, error) {
        if (emitEngineEvent(eventHandlers, 'workerCrash', { workerId, indexNames, error }) === 0) {
          console.warn(`Worker ${workerId} crashed:`, error)
        }
      },
    },
    vectorCopyPolicy,
  )

  const rebalanceRouter = createPartitionRouter()
  const waqMap = new Map<string, ReturnType<typeof createWriteAheadQueue>>()
  const rebalanceTargets = new Map<string, number>()

  function guardShutdown(): void {
    if (shutdownState.isShutdown) {
      throw new NarsilError(ErrorCodes.INSTANCE_SHUT_DOWN, 'This Narsil instance has been shut down')
    }
  }

  function requireIndex(indexName: string): IndexRegistryEntry {
    const entry = indexRegistry.get(indexName)
    if (!entry) {
      throw new NarsilError(ErrorCodes.INDEX_NOT_FOUND, `Index "${indexName}" does not exist`, { indexName })
    }
    return entry
  }

  function bufferIfRebalancing(indexName: string, entry: BufferedMutation): QueuedWrite | undefined {
    if (!rebalancingIndexes.has(indexName)) return
    const waq = waqMap.get(indexName)
    if (!waq) return
    const prepare = rebalanceCtx.prepareQueuedMutation
    if (prepare === undefined) throw new NarsilError(ErrorCodes.PARTITION_CORRUPTED, 'The write queue is not ready')
    return prepare(waq, requireManager(indexName), entry, requireIndex(indexName).vectorFieldPaths, durability !== null)
  }

  function requireManager(indexName: string): PartitionManager {
    const manager = executor.getManager(indexName)
    if (!manager) {
      throw new NarsilError(ErrorCodes.INDEX_NOT_FOUND, `Index "${indexName}" manager not found`, { indexName })
    }
    return manager
  }

  async function createIndexFromMetadata(metadata: IndexMetadata, loadData: boolean): Promise<void> {
    const { createIndexFromMetadata: createIndexFromMetadataOp } = await loadOptionalWrites()
    return createIndexFromMetadataOp(
      {
        config,
        executor,
        indexRegistry,
        embeddingAdapters,
        filesystemDurability,
        indexState: () => indexState,
        analysisRebuild: () => analysisRebuild,
      },
      metadata,
      loadData,
    )
  }

  let invalidation: InvalidationIntegration | null = null

  const durability =
    durabilityTier === null || durabilityWiring === null
      ? null
      : durabilityWiring.createDurabilityFromTier(durabilityTier, {
          getManager: indexName => executor.getManager(indexName),
          indexRegistry,
          createIndexFromMetadata,
          emitFatalError(error: Error) {
            emitEngineEvent(eventHandlers, 'durabilityError', { error })
          },
          emitLayoutUpgrade(event) {
            emitEngineEvent(eventHandlers, 'layoutUpgrade', event)
          },
          emitCheckpointHeld(report) {
            emitEngineEvent(eventHandlers, 'checkpointHeld', report)
          },
          queueDiskAdoption: orchestrator.queueDiskAdoption,
          awaitCopiesOfIndex: indexName => orchestrator.awaitReplication(indexName),
          publishCheckpointedPartitions: (indexName, partitions) =>
            invalidation?.publishPartitions(indexName, partitions) ?? Promise.resolve(),
          engineCore: () => engineCore,
        })

  const invalidationCode = config?.invalidation === undefined ? null : (durabilityWiring ?? (await loadStorageCode()))
  invalidation =
    invalidationCode?.createInvalidationFromConfig(
      config,
      durabilityTier?.kind ?? null,
      {
        getManager: indexName => executor.getManager(indexName) ?? undefined,
        reloadIndex: indexName =>
          emitWriteEventAfter(
            { eventHandlers, mutationCtx },
            indexName,
            invalidationCode.reloadIndexAndCopies(orchestrator, durability, indexName),
          ),
        onError(error: Error) {
          if (emitEngineEvent(eventHandlers, 'invalidationError', { error }) === 0) {
            console.warn('Invalidation error:', error)
          }
        },
      },
      indexRegistry,
    ) ?? null

  const notifierWiring: NotifierWiring = {
    eventHandlers,
    indexRegistry,
    getManager: indexName => executor.getManager(indexName),
    capacityScope,
  }
  const watermarkNotifier = wireWatermarkNotifier(notifierWiring)
  const heapPressureNotifier = wireHeapPressureNotifier(notifierWiring)

  const analysisRebuild = wireAnalysisRebuild({
    config: config?.analysis,
    eventHandlers,
    getManager: indexName => executor.getManager(indexName),
    desyncIndex: indexName => orchestrator.desyncIndex(indexName),
    resyncIndex: (indexName, wasPromoted) => orchestrator.resyncIndex(indexName, wasPromoted),
    recordCurrentAnalysis: indexName => {
      const entry = indexRegistry.get(indexName)
      if (entry === undefined || analysisRebuild.isStale(indexName)) return
      entry.analysisRevision = entry.language.revision
      entry.arrayPositionGap = ARRAY_POSITION_GAP
    },
    hasPendingChange: indexName => (indexRegistry.get(indexName)?.pendingAnalysis ?? null) !== null,
    durabilityManager: durability?.manager ?? null,
  })

  const indexState = wireIndexState({
    config: config?.lifecycle,
    durability,
    executor,
    orchestrator,
    analysisRebuild,
    indexRegistry,
    rebalancingIndexes,
    requireManager,
    resumeChange: async indexName => {
      if ((indexRegistry.get(indexName)?.pendingAnalysis ?? null) === null) return
      await (await loadRestoreQueue()).resumeChangeOf(engineCore, indexName)
    },
    onClose: hooks?.onIndexClose,
    onOpen: indexName => {
      heapPressureNotifier.check(indexName)
      return hooks?.onIndexOpen?.(indexName)
    },
    onAccess: indexName => orchestrator.noteAccess(indexName),
  })

  const mutationCtx: MutationContext = {
    executor,
    pluginRegistry,
    durability,
    orchestrator,
    idGenerator,
    abortController,
    guardShutdown,
    requireIndex,
    requireManager,
    bufferIfRebalancing,
    awaitRebalanceReplay: indexName => waqMap.get(indexName)?.whenReplayed() ?? Promise.resolve(),
    isRebalancing: indexName => rebalancingIndexes.has(indexName),
    pendingRebalanceWrites: indexName => waqMap.get(indexName)?.size ?? 0,
    rebalanceTargetPartitionCount: indexName => rebalanceTargets.get(indexName),
    bufferedDocState: (indexName, docId) => waqMap.get(indexName)?.bufferedDocState(docId),
    capacityScope,
    checkWatermark: watermarkNotifier.check,
    checkHeapPressure: heapPressureNotifier.check,
    memoryWriteBlock: createMemoryWriteBlock({
      settings: config?.memory,
      capacityScope,
      source: { indexRegistry, executor },
    }),
  }

  const rebalanceCtx: RebalanceContext = {
    router: rebalanceRouter,
    waqMap,
    rebalancingIndexes,
    rebalanceTargets,
    eventHandlers,
    pluginRegistry,
    orchestrator,
    durabilityManager: durability?.manager ?? null,
    checkWatermark: watermarkNotifier.check,
    requireIndex,
  }

  const engineCore: EngineCore = {
    executor,
    pluginRegistry,
    durability,
    filesystemDurability,
    invalidation,
    idGenerator,
    indexRegistry,
    embeddingAdapters,
    restoringBindings: new IndexRegistry(embeddingAdapters),
    rerankAdapters,
    rerankSettings,
    eventHandlers,
    shutdownState,
    abortController,
    orchestrator,
    rebalanceRouter,
    rebalancingIndexes,
    restoresInFlight: new Map(),
    waqMap,
    guardShutdown,
    requireIndex,
    requireManager,
    bufferIfRebalancing,
    watermarkNotifier,
    heapPressureNotifier,
    analysisRebuild,
    indexState,
    mutationCtx,
    rebalanceCtx,
    patternWorkCap: config?.patternWorkCap ?? DEFAULT_PATTERN_WORK_CAP,
  }
  return engineCore
}
