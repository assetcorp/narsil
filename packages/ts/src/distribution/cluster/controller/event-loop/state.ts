import type { NodeEvent, NodeRegistration } from '../../../coordinator/types'
import type { NodeTransport } from '../../../transport/types'
import { DEFAULT_CONTROLLER_CONFIG } from '../../constants'

export interface EventLoopState {
  unwatchNodes: (() => void) | null
  placementByNodeId: Map<string, string>
  topologyEpoch: number
  unwatchSchemas: (() => void) | null
  unwatchTransport: (() => void) | null
  knownIndexes: Set<string>
  debounceTimer: ReturnType<typeof setTimeout> | null
  debounceDueAt: number | null
  teardownTimers: Map<string, ReturnType<typeof setTimeout>>
  schemaQueues: Map<string, Promise<void>>
  insyncQueue: Promise<void>
  transport: NodeTransport | null
  controllerNodeId: string | null
  nodeLeftDelayMs: number
  departedAt: Map<string, number>
  departureTimer: ReturnType<typeof setTimeout> | null
  rebalanceDrivers: Map<string, string>
  rebalanceEpoch: number
  unwatchMetadata: (() => void) | null
  analysisDrivers: Map<string, { again: boolean }>
  schemasListed: boolean
  indexesAwaitingHolders: Set<string>
  holderRetryTimer: ReturnType<typeof setTimeout> | null
}

/**
 * Builds the state an active controller's event loop keeps, which starts with no watcher registered and no timer
 * pending.
 *
 * @param initialIndexNames - The indexes the controller starts with, which it allocates on its first run.
 * @param nodeLeftDelayMs - How long the controller waits after a node leaves before it moves that node's replicas.
 * @returns The fresh state, ready for {@link startEventLoop}.
 */
export function createEventLoopState(
  initialIndexNames: string[],
  nodeLeftDelayMs: number = DEFAULT_CONTROLLER_CONFIG.nodeLeftDelayMs,
): EventLoopState {
  return {
    nodeLeftDelayMs,
    departedAt: new Map(),
    departureTimer: null,
    unwatchNodes: null,
    placementByNodeId: new Map(),
    topologyEpoch: 0,
    unwatchSchemas: null,
    unwatchTransport: null,
    knownIndexes: new Set(initialIndexNames),
    debounceTimer: null,
    debounceDueAt: null,
    teardownTimers: new Map(),
    schemaQueues: new Map(),
    insyncQueue: Promise.resolve(),
    transport: null,
    controllerNodeId: null,
    rebalanceDrivers: new Map(),
    rebalanceEpoch: 0,
    unwatchMetadata: null,
    analysisDrivers: new Map(),
    schemasListed: false,
    indexesAwaitingHolders: new Set(),
    holderRetryTimer: null,
  }
}

/**
 * Drops every watcher and timer the event loop registered, so that a controller which stood down leaves no work
 * running.
 *
 * The state stays usable afterwards, because a node that regains the controller lease starts its event loop again
 * over the same state.
 *
 * @param state - The event loop state to clear.
 */
export function clearEventLoopWatchers(state: EventLoopState): void {
  if (state.unwatchNodes !== null) {
    state.unwatchNodes()
    state.unwatchNodes = null
  }
  state.placementByNodeId.clear()
  state.topologyEpoch += 1
  if (state.unwatchSchemas !== null) {
    state.unwatchSchemas()
    state.unwatchSchemas = null
  }
  if (state.unwatchTransport !== null) {
    state.unwatchTransport()
    state.unwatchTransport = null
  }
  if (state.debounceTimer !== null) {
    clearTimeout(state.debounceTimer)
    state.debounceTimer = null
  }
  state.debounceDueAt = null
  for (const timer of state.teardownTimers.values()) {
    clearTimeout(timer)
  }
  state.teardownTimers.clear()
  if (state.departureTimer !== null) {
    clearTimeout(state.departureTimer)
    state.departureTimer = null
  }
  state.departedAt.clear()
  state.rebalanceDrivers.clear()
  state.rebalanceEpoch += 1
  state.unwatchMetadata?.()
  state.unwatchMetadata = null
  state.analysisDrivers.clear()
  if (state.holderRetryTimer !== null) {
    clearTimeout(state.holderRetryTimer)
    state.holderRetryTimer = null
  }
  state.indexesAwaitingHolders.clear()
  state.schemasListed = false
}

export function inSchemaQueue(state: EventLoopState, indexName: string, task: () => Promise<void>): Promise<void> {
  const queued = (state.schemaQueues.get(indexName) ?? Promise.resolve()).then(task)
  const settled = queued.then(
    () => undefined,
    () => undefined,
  )
  state.schemaQueues.set(indexName, settled)
  void settled.then(() => {
    if (state.schemaQueues.get(indexName) === settled) state.schemaQueues.delete(indexName)
  })
  return queued
}

function placementOf(registration: NodeRegistration): string {
  const { memory: _memory, partitionBytes: _partitionBytes, ...placement } = registration
  return JSON.stringify(placement)
}

export function samePlacement(previous: NodeRegistration[], current: NodeRegistration[]): boolean {
  if (previous.length !== current.length) return false
  const placements = new Map(previous.map(node => [node.nodeId, placementOf(node)]))
  return current.every(node => {
    if (typeof node.startedAt !== 'string' || node.startedAt.length === 0) return false
    const matches = placements.get(node.nodeId) === placementOf(node)
    return matches && placements.delete(node.nodeId)
  })
}

export function changesTopology(state: EventLoopState, event: NodeEvent): boolean {
  if (event.type === 'node_left' || event.registration === null) {
    state.placementByNodeId.delete(event.nodeId)
    state.departedAt.set(event.nodeId, Date.now())
    state.topologyEpoch += 1
    return true
  }
  state.departedAt.delete(event.nodeId)
  const placement = placementOf(event.registration)
  if (state.placementByNodeId.get(event.nodeId) === placement) {
    return false
  }
  state.placementByNodeId.set(event.nodeId, placement)
  state.topologyEpoch += 1
  return true
}
