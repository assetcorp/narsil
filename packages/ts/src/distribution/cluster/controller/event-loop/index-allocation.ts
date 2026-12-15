import { ErrorCodes, NarsilError } from '../../../../errors'
import type { AllocationTable, ClusterCoordinator, NodeRegistration } from '../../../coordinator/types'
import type { NodeTransport } from '../../../transport/types'
import { allocate } from '../../allocator/index'
import { ALLOCATION_CAS_ATTEMPTS } from '../../constants'
import { putAllocationOver } from '../../in-sync-version'
import { getIndexMetadata } from '../../index-metadata'
import { belongsToAnotherIndex, stampedWith } from '../../table-identity'
import { handOverLeads, type LeadHandoffContext, type LeadMove, liftHandoffs } from './lead-handoff'
import { compatibleNodes, nodesForEachIndex } from './previous-document-placement'
import { samePlacement } from './state'
import { confirmFailoverCopies } from './unassigned-recovery'

export type RetainedNodes = (table: AllocationTable) => ReadonlySet<string>

export const RETAIN_NONE: RetainedNodes = () => new Set()

export interface IndexAllocationRun {
  coordinator: ClusterCoordinator
  knownIndexes: ReadonlySet<string>
  writerNodeId: string
  transport: NodeTransport | null
  indexName: string
  nodes: NodeRegistration[]
  isActive: () => boolean
  retainedFor?: RetainedNodes
}

function missingHolder(table: AllocationTable, nodes: NodeRegistration[]): boolean {
  const live = new Set(nodes.map(node => node.nodeId))
  for (const { primary, inSyncSet } of table.assignments.values()) {
    if ((primary !== null && !live.has(primary)) || inSyncSet.some(id => !live.has(id))) return true
  }
  return false
}

async function sameMembership(run: IndexAllocationRun): Promise<boolean> {
  const nodes = compatibleNodes(await run.coordinator.listNodes())
  const nodesFor = await nodesForEachIndex(run.coordinator, nodes, run.knownIndexes)
  return samePlacement(run.nodes, nodesFor(run.indexName))
}

async function allocateIndex(run: IndexAllocationRun, handoffs: LeadHandoffContext, held: LeadMove[]) {
  const { coordinator, writerNodeId, indexName, nodes, isActive } = run
  const retainedFor = run.retainedFor ?? RETAIN_NONE
  for (let attempt = 0; attempt < ALLOCATION_CAS_ATTEMPTS; attempt++) {
    if (!isActive()) return false
    const storedTable = await coordinator.getAllocation(indexName)
    if (!isActive()) return false
    const metadata = await getIndexMetadata(coordinator, indexName)
    if (metadata === null || !isActive()) return false
    const currentTable =
      storedTable !== null && belongsToAnotherIndex(storedTable, metadata.indexUuid) ? null : storedTable
    if (currentTable?.generation !== undefined) return false
    if (attempt > 0 || (currentTable !== null && missingHolder(currentTable, nodes))) {
      if (!(await sameMembership(run)) || !isActive()) return false
    }
    if (currentTable === null && ((await coordinator.getSchema(indexName)) === null || !isActive())) return false
    const result = allocate(
      nodes,
      currentTable,
      indexName,
      metadata.partitionCount,
      metadata.replicationFactor,
      metadata.constraints,
      currentTable === null ? undefined : retainedFor(currentTable),
    )
    await confirmFailoverCopies(run.transport, writerNodeId, nodes, currentTable, result.table, metadata.indexUuid)
    if (!isActive()) return false
    const handedOver = await handOverLeads(handoffs, currentTable, result.table, held)
    if (!isActive()) return false
    const table = stampedWith(handedOver, metadata.indexUuid)
    if (await putAllocationOver(coordinator, indexName, storedTable, table, writerNodeId)) return true
  }
  throw new NarsilError(
    ErrorCodes.ALLOCATION_FAILED,
    `Allocation for index '${indexName}' lost ${ALLOCATION_CAS_ATTEMPTS} compare-and-set attempts`,
    { indexName, attempts: ALLOCATION_CAS_ATTEMPTS },
  )
}

export async function runAllocatorForIndex(run: IndexAllocationRun): Promise<boolean> {
  const handoffs: LeadHandoffContext = {
    transport: run.transport,
    senderId: run.writerNodeId,
    indexName: run.indexName,
    nodes: run.nodes,
  }
  const held: LeadMove[] = []
  let written = false
  try {
    written = await allocateIndex(run, handoffs, held)
    return written
  } finally {
    if (!written) await liftHandoffs(handoffs, held)
  }
}
