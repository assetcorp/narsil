import { readProcessMemoryUse } from '#platform/process-limit'
import { ErrorCodes, isNarsilError } from '../../errors'
import type { SnapshotMemoryCheck } from './types'

export function readSnapshotMemory(): { usedBytes: number; limitBytes: number } | null {
  const memory = readProcessMemoryUse()
  return memory === null ? null : { usedBytes: memory.processBytes, limitBytes: memory.limitBytes }
}

export function restoreShortfall(error: unknown, archiveBytes: number): SnapshotMemoryCheck | null {
  if (!isNarsilError(error) || error.code !== ErrorCodes.RESTORE_MEMORY_EXCEEDED) return null
  const { budget, neededBytes, availableBytes } = error.details
  if (budget !== 'process' || typeof neededBytes !== 'number' || typeof availableBytes !== 'number') return null
  const memory = readProcessMemoryUse()
  if (memory === null || neededBytes <= availableBytes) return null
  return {
    archiveBytes,
    requiredBytes: neededBytes,
    availableBytes: Math.max(0, availableBytes),
    heapLimitBytes: memory.limitBytes,
  }
}
