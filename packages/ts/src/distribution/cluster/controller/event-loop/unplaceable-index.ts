import { ErrorCodes, NarsilError } from '../../../../errors'
import type { AllocationTable, ClusterCoordinator, NodeRegistration } from '../../../coordinator/types'
import { assignmentsWithoutDepartedNodes } from '../../allocator/departed-nodes'
import { ALLOCATION_CAS_ATTEMPTS } from '../../constants'
import { putAllocationOver } from '../../in-sync-version'
import { getIndexMetadata } from '../../index-metadata'
import { belongsToAnotherIndex, stampedWith } from '../../table-identity'
import { dataNodes } from './previous-document-placement'
import { samePlacement } from './state'

export async function failOverWithoutPlacement(
  coordinator: ClusterCoordinator,
  writerNodeId: string,
  indexName: string,
  registeredData: NodeRegistration[],
  isActive: () => boolean,
  retainedFor: (table: AllocationTable) => ReadonlySet<string>,
): Promise<boolean> {
  const registeredNodeIds = new Set(registeredData.map(node => node.nodeId))
  for (let attempt = 0; attempt < ALLOCATION_CAS_ATTEMPTS; attempt++) {
    const table = await coordinator.getAllocation(indexName)
    if (table === null || table.generation !== undefined || !isActive()) return false
    const metadata = await getIndexMetadata(coordinator, indexName)
    if (metadata === null || belongsToAnotherIndex(table, metadata.indexUuid)) return false
    const assignments = assignmentsWithoutDepartedNodes(table.assignments, registeredNodeIds, retainedFor(table))
    if (assignments === null) return true
    if (!samePlacement(registeredData, dataNodes(await coordinator.listNodes())) || !isActive()) return false
    const next = stampedWith({ ...table, version: table.version + 1, assignments }, metadata.indexUuid)
    if (await putAllocationOver(coordinator, indexName, table, next, writerNodeId)) return true
  }

  throw new NarsilError(
    ErrorCodes.ALLOCATION_FAILED,
    `Allocation for index '${indexName}' lost ${ALLOCATION_CAS_ATTEMPTS} compare-and-set attempts`,
    { indexName, attempts: ALLOCATION_CAS_ATTEMPTS },
  )
}
