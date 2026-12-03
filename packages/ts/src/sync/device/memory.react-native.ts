import { readProcessMemoryUse } from '#platform/process-limit'

export function readSnapshotMemory(): { usedBytes: number; limitBytes: number } | null {
  const memory = readProcessMemoryUse()
  return memory === null ? null : { usedBytes: memory.processBytes, limitBytes: memory.limitBytes }
}
