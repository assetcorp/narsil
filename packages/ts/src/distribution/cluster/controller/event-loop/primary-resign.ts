import type { ClusterCoordinator, PartitionAssignment } from '../../../coordinator/types'
import { isRecord, isValidInteger } from '../../../payload-guards'
import { createInsyncConfirmMessage } from '../../../replication/codec'
import { INSYNC_CAS_ATTEMPTS } from '../../../replication/constants'
import type { NodeTransport, PrimaryResignPayload, RespondFn, TransportMessage } from '../../../transport/types'
import { handleLostNodes } from '../../allocator/lost-nodes'
import { putAllocationOver } from '../../in-sync-version'
import { getIndexMetadata } from '../../index-metadata'
import { rewriteForCurrentIndex } from '../../table-identity'
import { scheduleDebouncedAllocation } from './allocation'
import { enqueue, readRequestOrRefuse } from './insync-messages'
import type { EventLoopState } from './state'
import { confirmFailoverCopies } from './unassigned-recovery'

export function validatePrimaryResignPayload(decoded: unknown): PrimaryResignPayload | null {
  if (!isRecord(decoded)) return null
  if (typeof decoded.indexName !== 'string' || typeof decoded.indexUuid !== 'string') return null
  if (!isValidInteger(decoded.partitionId) || !isValidInteger(decoded.primaryTerm)) return null
  return {
    indexName: decoded.indexName,
    indexUuid: decoded.indexUuid,
    partitionId: decoded.partitionId,
    primaryTerm: decoded.primaryTerm,
  }
}

function failedOver(
  assignment: PartitionAssignment,
  resigningNodeId: string,
  remainingNodeIds: Set<string>,
): PartitionAssignment {
  const copy: PartitionAssignment = {
    ...assignment,
    replicas: [...assignment.replicas],
    inSyncSet: [...assignment.inSyncSet],
  }
  handleLostNodes(new Map([[0, copy]]), remainingNodeIds, new Set([resigningNodeId]), new Map())
  return copy
}

async function resign(
  payload: PrimaryResignPayload,
  sourceId: string,
  coordinator: ClusterCoordinator,
  controllerNodeId: string,
  transport: NodeTransport | null,
): Promise<boolean> {
  const metadata = await getIndexMetadata(coordinator, payload.indexName)
  if (metadata === null || metadata.indexUuid !== payload.indexUuid) return false
  for (let attempt = 0; attempt < INSYNC_CAS_ATTEMPTS; attempt++) {
    const table = await coordinator.getAllocation(payload.indexName)
    const assignment = table?.assignments.get(payload.partitionId)
    if (table === null || assignment === undefined) return false
    if (assignment.primary !== sourceId || assignment.primaryTerm !== payload.primaryTerm) return false
    if (assignment.state === 'UNASSIGNED') return false
    const nodes = (await coordinator.listNodes()).filter(node => node.nodeId !== sourceId)
    const registered = new Set(nodes.map(node => node.nodeId))
    const assignments = new Map(table.assignments)
    assignments.set(payload.partitionId, failedOver(assignment, sourceId, registered))
    const next = { ...table, version: table.version + 1, assignments }
    await confirmFailoverCopies(transport, controllerNodeId, nodes, table, next, payload.indexUuid)
    const rewritten = await rewriteForCurrentIndex(coordinator, next)
    if (rewritten === null) return false
    if (await putAllocationOver(coordinator, payload.indexName, table, rewritten, controllerNodeId)) return true
  }
  return false
}

export function handlePrimaryResignMessage(
  state: EventLoopState,
  message: TransportMessage,
  respond: RespondFn,
  coordinator: ClusterCoordinator,
  nodeId: string,
  isActive: () => boolean,
  onError?: (indexName: string, error: unknown) => void,
): void {
  const payload = readRequestOrRefuse(message, respond, nodeId, validatePrimaryResignPayload, 'PrimaryResignPayload')
  if (payload === null) return

  enqueue(state, async () => {
    const accepted = isActive() && (await resign(payload, message.sourceId, coordinator, nodeId, state.transport))
    const confirm = { indexName: payload.indexName, partitionId: payload.partitionId, accepted }
    await respond(createInsyncConfirmMessage(confirm, nodeId, message.requestId))
    if (accepted && isActive()) scheduleDebouncedAllocation(state, coordinator, isActive, onError)
  })
}
