import type { DevicePosition, DeviceSyncStore, KeptEntry } from '../types'

export async function saveKeptCheckpoint(
  store: DeviceSyncStore,
  position: DevicePosition,
  retained: KeptEntry[],
): Promise<void> {
  if (retained.length === 0) {
    await store.writePosition(position)
    await store.clearKeptEntries()
    return
  }
  if (store.replaceKeptEntries !== undefined) {
    await store.writePosition(position)
    await store.replaceKeptEntries(retained)
    return
  }
  const replayFrom = [...position.seqNos]
  retained.sort((a, b) => a.seqNo - b.seqNo)
  for (const entry of retained) {
    const saved = replayFrom[entry.partitionId]
    if (saved !== undefined) replayFrom[entry.partitionId] = Math.min(saved, Math.max(0, entry.seqNo - 1))
  }
  await store.writePosition({ epoch: position.epoch, seqNos: replayFrom })
  await store.clearKeptEntries()
  for (const entry of retained) await store.keepEntries([entry])
  await store.writePosition(position)
}
