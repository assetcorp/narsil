import { ErrorCodes, NarsilError } from '../../../errors'
import { decode } from '../../../serialization/msgpack'
import type { AllocationTable } from '../../coordinator/types'
import { sendToEveryPartition } from '../../query/failover'
import { randomSelector, selectReplicasForQuery } from '../../query/selection'
import type { TransportMessage } from '../../transport/types'
import type { AnalysisView } from '../analysis-change/view'
import type { Bm25View } from '../bm25-view'
import type { ClusterLocalEngine } from '../local-engine'
import { readRejectionOf, refuseDecodeWithoutRoom, sendToNode } from '../node-messaging'
import { type LiveAllocationReader, liveAllocationOnce } from '../routable-allocation'
import type { SearchContextRegistry } from '../search-contexts'
import type { ClusterNodeConfig } from '../types'
import type { Placements } from './placements'
import type { VectorReadView } from './vector-reads'

export interface ClusterReadDeps {
  config: ClusterNodeConfig
  shutdownSignal: AbortSignal
  nodeId: string
  engine: ClusterLocalEngine
  resolveNodeTargets: (targetNodeId: string) => Promise<string[]>
  readLiveAllocation?: LiveAllocationReader
  searchContexts?: SearchContextRegistry
  bm25View: Bm25View
  analysisView: AnalysisView
  vectorReads: VectorReadView
  placements: Placements
}

export interface ScatterGroup {
  nodeId: string
  partitionIds: number[]
}

export async function gatherFromEveryPartition<T>(
  allocation: AllocationTable,
  indexName: string,
  read: (group: ScatterGroup) => Promise<T>,
  readLive?: LiveAllocationReader,
): Promise<T[]> {
  let routing = selectReplicasForQuery(allocation, randomSelector)
  if (routing.unavailablePartitions.length > 0) {
    const live = await liveAllocationOnce(readLive, indexName)
    if (live !== null) routing = selectReplicasForQuery(live, randomSelector)
  }
  if (routing.unavailablePartitions.length > 0) {
    throw new NarsilError(
      ErrorCodes.QUERY_NO_ACTIVE_REPLICA,
      `No active replica serves one or more partitions of index '${indexName}'`,
      { indexName, partitionIds: [...routing.unavailablePartitions].sort((a, b) => a - b) },
    )
  }
  const answered = await sendToEveryPartition(routing, (nodeId, partitionIds) => read({ nodeId, partitionIds }))
  return answered.map(answer => answer.result)
}

/**
 * Sends one read request to another node and returns the validated answer.
 *
 * A transport failure becomes a coded {@link NarsilError} that names the target node, and a node answering with an
 * error message raises the code that node sent, so that every read failure reaches the caller as one kind of error
 * whatever went wrong underneath.
 *
 * @param deps - The cluster configuration, this node's id, the local engine, and the node target resolver.
 * @param targetNodeId - The node to ask.
 * @param message - The request to send.
 * @param indexName - The index being read, which names the error.
 * @param validate - Reads the answer out of the decoded payload.
 * @param boundDecode - Refuses the answer before decoding it where decoding it would leave this node without room in
 * memory, for an answer that can hold many documents.
 * @returns The validated answer.
 * @throws A {@link NarsilError} where the node could not be reached, timed out, or refused the request, or where this
 * node has no room in memory to decode the answer.
 */
export async function sendReadRequest<T>(
  deps: ClusterReadDeps,
  targetNodeId: string,
  message: TransportMessage,
  indexName: string,
  validate: (decoded: unknown) => T,
  boundDecode = false,
): Promise<T> {
  const response = await sendToNode(deps.config, targetNodeId, message, {
    message: `Node '${targetNodeId}' did not answer a read request for index '${indexName}'`,
    details: { indexName },
  })
  if (boundDecode) refuseDecodeWithoutRoom(response.payload)
  const decoded = decode(response.payload) as Record<string, unknown>
  if (response.type.endsWith('.error') || response.type === 'error' || decoded.error === true) {
    throw readRejectionOf(decoded, targetNodeId, indexName)
  }
  return validate(decoded)
}
