import { ErrorCodes, NarsilError } from '../../errors'
import { getIndexMetadata } from '../cluster/index-metadata'
import type { AllocationTable, ClusterCoordinator } from '../coordinator/types'
import { markNodeRejection } from '../query/failover'
import type { QueryAllocation } from '../query/types'
import type { ClusterLocalEngine } from './local-engine'
import { routableAllocation } from './routable-allocation'

export function holdsAnotherIndex(localUuid: string | null | undefined, requestedUuid: unknown): boolean {
  return typeof requestedUuid === 'string' && typeof localUuid === 'string' && localUuid !== requestedUuid
}

function missingIndex(indexName: string): never {
  throw markNodeRejection(
    new NarsilError(ErrorCodes.INDEX_NOT_FOUND, `The requested index '${indexName}' no longer exists`, { indexName }),
  )
}

async function storedQueryUuid(coordinator: ClusterCoordinator, indexName: string): Promise<string> {
  return (await getIndexMetadata(coordinator, indexName))?.indexUuid ?? missingIndex(indexName)
}

function hasQueryIdentity(table: AllocationTable): table is QueryAllocation {
  return typeof table.indexUuid === 'string'
}

export async function queryAllocation(
  coordinator: ClusterCoordinator,
  indexName: string,
): Promise<QueryAllocation | null> {
  const table = await routableAllocation(coordinator, indexName)
  if (!table || hasQueryIdentity(table)) return table
  return { ...table, indexUuid: await storedQueryUuid(coordinator, indexName) }
}

export async function currentQueryAllocation(
  coordinator: ClusterCoordinator,
  indexName: string,
  indexUuid: string,
): Promise<QueryAllocation> {
  const route = await queryAllocation(coordinator, indexName)
  if (!route) throw new NarsilError(ErrorCodes.INDEX_NOT_FOUND, `Index '${indexName}' no longer exists`, { indexName })
  if (route.indexUuid !== indexUuid) missingIndex(indexName)
  return route
}

export async function requireQueryCopy(
  deps: { engine: ClusterLocalEngine; coordinator: ClusterCoordinator },
  indexName: string,
  indexUuid: string | undefined,
): Promise<string | null | undefined> {
  if (indexUuid === undefined) return
  const held = deps.engine.indexUuidOf(indexName)
  if (held === undefined)
    throw new NarsilError(ErrorCodes.QUERY_NO_ACTIVE_REPLICA, `This node holds no copy of index '${indexName}'`, {
      indexName,
    })
  if (held === null && (await storedQueryUuid(deps.coordinator, indexName)) === indexUuid) return null
  if (held !== indexUuid) missingIndex(indexName)
  return held
}
