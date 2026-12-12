import { fnv1a } from '../../../core/hash'
import { ErrorCodes, NarsilError } from '../../../errors'
import type { AllocationTable, PartitionAssignment } from '../../coordinator/types'
import { routableAllocation } from '../routable-allocation'
import { initialisingHere, liveWritablePartition } from './initialising-partition'
import type { PrimaryAssignmentResolution, WriteRoutingDeps } from './types'

export function resolvePartitionId(docId: string, partitionCount: number): number {
  return fnv1a(docId) % partitionCount
}

export async function resolveNodeTargets(nodeId: string, deps: WriteRoutingDeps): Promise<string[]> {
  if (deps.resolveNodeTargets === undefined) {
    return [nodeId]
  }
  const targets = await deps.resolveNodeTargets(nodeId)
  return targets.length > 0 ? targets : [nodeId]
}

const refusedFromStaleViews = new WeakSet<NarsilError>()

export function refusedFromStaleView(error: unknown): boolean {
  return error instanceof NarsilError && refusedFromStaleViews.has(error)
}

export function requireAssignedPrimary(
  assignment: PartitionAssignment | undefined,
  indexName: string,
  partitionId: number,
  viewStale = false,
): PartitionAssignment & { primary: string } {
  if (assignment === undefined || assignment.primary === null) {
    const refusal = new NarsilError(
      ErrorCodes.PARTITION_UNASSIGNED,
      `No primary assigned for partition ${partitionId} of index '${indexName}'`,
      { indexName, partitionId },
    )
    if (viewStale) refusedFromStaleViews.add(refusal)
    throw refusal
  }

  return assignment as PartitionAssignment & { primary: string }
}

function leadsPartitionOf(table: AllocationTable | null, docId: string, nodeId: string): boolean {
  if (table === null) return false
  const assignment = table.assignments.get(resolvePartitionId(docId, table.assignments.size))
  return assignment?.primary === nodeId
}

export interface CheckedAllocation {
  table: AllocationTable
  viewStale: boolean
}

export async function liveAllocationOf(
  watched: AllocationTable,
  indexName: string,
  deps: WriteRoutingDeps,
): Promise<CheckedAllocation> {
  if (deps.readLiveAllocation === undefined) return { table: watched, viewStale: false }
  try {
    const live = await deps.readLiveAllocation(indexName)
    return { table: live !== null && live.assignments.size > 0 ? live : watched, viewStale: false }
  } catch (_) {
    return { table: watched, viewStale: true }
  }
}

export async function resolvePrimaryAssignment(
  indexName: string,
  docId: string,
  deps: WriteRoutingDeps,
  requireLocalPrimary: boolean,
): Promise<PrimaryAssignmentResolution | null> {
  let table = await routableAllocation(deps.coordinator, indexName)
  if (requireLocalPrimary && deps.refreshAllocation !== undefined && !leadsPartitionOf(table, docId, deps.nodeId)) {
    const live = await deps.refreshAllocation(indexName)
    if (live !== null && live.assignments.size > 0) table = live
  }

  if (table === null) {
    if (requireLocalPrimary) {
      throw new NarsilError(
        ErrorCodes.QUERY_ROUTING_FAILED,
        `No allocation table is available for forwarded write to index '${indexName}'`,
        { indexName },
      )
    }
    return null
  }

  let partitionId = resolvePartitionId(docId, table.assignments.size)
  let held = table.assignments.get(partitionId)
  let viewStale = false
  if (!requireLocalPrimary && (held === undefined || held.primary === null)) {
    const checked = await liveAllocationOf(table, indexName, deps)
    table = checked.table
    viewStale = checked.viewStale
    partitionId = resolvePartitionId(docId, table.assignments.size)
    held = table.assignments.get(partitionId)
  }
  const assignment = requireAssignedPrimary(held, indexName, partitionId, viewStale)

  if (requireLocalPrimary && assignment.primary !== deps.nodeId) {
    throw new NarsilError(
      ErrorCodes.PARTITION_NOT_PRIMARY,
      `Node '${deps.nodeId}' is not primary for partition ${partitionId} of index '${indexName}'`,
      { indexName, partitionId, primaryNodeId: assignment.primary, localNodeId: deps.nodeId },
    )
  }

  if (initialisingHere(assignment, deps.nodeId)) {
    return { ...(await liveWritablePartition(deps, indexName, partitionId)), partitionId }
  }
  return { table, partitionId, assignment }
}

export function assertSufficientActiveReplicas(
  indexName: string,
  partitionId: number,
  assignment: PartitionAssignment,
  deps: WriteRoutingDeps,
): void {
  const requiredActiveCopies = deps.waitForActiveReplicas ?? 1
  if (requiredActiveCopies <= 1) {
    return
  }

  const activeCopies = 1 + getInSyncReplicaTargets(assignment, deps.nodeId).length
  if (activeCopies < requiredActiveCopies) {
    throw new NarsilError(
      ErrorCodes.INSUFFICIENT_REPLICAS,
      `Write to partition ${partitionId} of index '${indexName}' requires ${requiredActiveCopies} active copies but only ${activeCopies} are available`,
      { indexName, partitionId, requiredActiveCopies, activeCopies },
    )
  }
}

export function getInSyncReplicaTargets(
  assignment: PartitionAssignment,
  localNodeId: string,
  pendingAdmissions: string[] = [],
): string[] {
  const configuredReplicas = new Set(assignment.replicas)
  const targets: string[] = []

  for (const nodeId of [...assignment.inSyncSet, ...pendingAdmissions]) {
    if (nodeId !== localNodeId && configuredReplicas.has(nodeId) && !targets.includes(nodeId)) {
      targets.push(nodeId)
    }
  }

  return targets
}
