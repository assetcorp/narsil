import { DEFAULT_HNSW_M } from '#platform/vector-core-host'
import { VECTOR_MEMORY_LIMITS } from '#platform/vector-memory-limits'
import { graphBytesPerOrdinal } from './hnsw/handles'
import { storeReservedBytes } from './vector-store/handles'

function fieldReservedBytes(ordinals: number, m: number, mMax0: number): number {
  return storeReservedBytes(ordinals) + ordinals * graphBytesPerOrdinal(m, mMax0)
}

export function fieldOrdinalCapacity(m: number = DEFAULT_HNSW_M, mMax0: number = m * 2): number {
  const limit = VECTOR_MEMORY_LIMITS.maxOrdinals
  const fullCapacityM = VECTOR_MEMORY_LIMITS.fullCapacityMaxM
  if (m <= fullCapacityM && mMax0 <= fullCapacityM * 2) return limit
  const budget = fieldReservedBytes(limit, fullCapacityM, fullCapacityM * 2)
  const bytesPerOrdinal = fieldReservedBytes(2, m, mMax0) - fieldReservedBytes(1, m, mMax0)
  let ordinals = Math.min(limit, Math.floor(budget / bytesPerOrdinal))
  while (ordinals > 0 && fieldReservedBytes(ordinals, m, mMax0) > budget) ordinals -= 1
  return ordinals
}

export function graphOrdinalCapacity(
  store: { readonly handles: { readonly maxOrdinals: number } },
  shape: { readonly m: number; readonly mMax0: number },
): number {
  return Math.min(store.handles.maxOrdinals, fieldOrdinalCapacity(shape.m, shape.mMax0))
}
