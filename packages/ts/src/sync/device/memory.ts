import type { SnapshotMemoryCheck } from './types'

export { readHeapStatistics as readSnapshotMemory } from '#platform/heap-statistics'

export function restoreShortfall(_error: unknown, _archiveBytes: number): SnapshotMemoryCheck | null {
  return null
}
