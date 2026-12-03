import { KEPT_ENTRY_FLUSH_BYTES, KEPT_ENTRY_FLUSH_IDLE_MS, KEPT_ENTRY_OVERHEAD_BYTES } from './constants'
import type { DeviceContext } from './context'
import { applyEntryLocally, applyWriteLocally, holdsIndex } from './local-writes'
import { saveKeptCheckpoint } from './stores/kept-checkpoint'
import type { DevicePosition, KeptEntry } from './types'

export interface Progress {
  position(): DevicePosition | null
  received(): readonly number[]
  recover(): Promise<void>
  keep(partitionId: number, entries: readonly KeptEntry[]): Promise<void>
  settleUploaded(sequences: readonly number[]): Promise<void>
  forgetDeferred(documentId: string): void
  beginAdoption(): Promise<DevicePosition | null>
  resumePrevious(position: DevicePosition | null): Promise<void>
  adopt(position: DevicePosition): Promise<void>
  reapplyQueue(): Promise<void>
  save(): Promise<void>
  reached(heads: readonly number[]): boolean
  setFlushThreshold(windowBytes: number): void
  setAcknowledge(acknowledge: ((seqNos: readonly number[]) => void) | null): void
  cancelFlush(): void
  unsavedBytes(): number
}

function entryBytes(entry: KeptEntry): number {
  return entry.documentId.length * 2 + (entry.document?.byteLength ?? 0) + KEPT_ENTRY_OVERHEAD_BYTES
}

export function createProgress(context: DeviceContext): Progress {
  const { engine, indexName, store, queue, work } = context
  let position: DevicePosition | null = null
  let received: number[] = []
  let unsaved = 0
  let keptCount = 0
  let flushThreshold = KEPT_ENTRY_FLUSH_BYTES
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  let acknowledge: ((seqNos: readonly number[]) => void) | null = null
  const deferred = new Map<string, KeptEntry>()
  const unappliedThrough = new Map<number, number>()

  function cancelFlush(): void {
    if (flushTimer !== null) clearTimeout(flushTimer)
    flushTimer = null
  }

  async function saveWithinWork(): Promise<void> {
    cancelFlush()
    if (position === null) return
    const advanced = unsaved > 0 || received.some((seqNo, partitionId) => seqNo !== position?.seqNos[partitionId])
    const compact = keptCount !== deferred.size && unappliedThrough.size === 0
    if (!advanced && !compact) return
    if (advanced) await context.makeDurable()
    const next = { epoch: position.epoch, seqNos: [...received] }
    if (compact) {
      await saveKeptCheckpoint(store, next, [...deferred.values()])
      keptCount = deferred.size
    } else {
      await store.writePosition(next)
    }
    position = next
    unsaved = 0
    acknowledge?.(next.seqNos)
  }

  function scheduleFlush(): void {
    if (context.stopped() || unsaved === 0) return
    if (unsaved >= flushThreshold) {
      cancelFlush()
      work.run(saveWithinWork).catch(context.report)
      return
    }
    if (flushTimer !== null) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      work.run(saveWithinWork).catch(context.report)
    }, KEPT_ENTRY_FLUSH_IDLE_MS)
  }

  async function reapplyQueue(): Promise<void> {
    if (!(await holdsIndex(engine, indexName))) return
    for (const write of queue.ordered()) {
      try {
        await applyWriteLocally(engine, indexName, write)
      } catch (error) {
        context.report(error)
      }
    }
  }

  async function recoverKept(saved: DevicePosition): Promise<void> {
    const newest = new Map<string, KeptEntry>()
    function collect(entry: KeptEntry): void {
      keptCount++
      const last = saved.seqNos[entry.partitionId]
      if (last === undefined) return
      const fresh = entry.seqNo > last
      if (fresh) {
        unsaved += entryBytes(entry)
        received[entry.partitionId] = Math.max(received[entry.partitionId] ?? last, entry.seqNo)
      }
      const held = queue.holdsDocument(entry.documentId)
      if (!held && !fresh) return
      const retained = held ? deferred : newest
      const previous = retained.get(entry.documentId)
      if (previous !== undefined && previous.seqNo >= entry.seqNo) return
      retained.delete(entry.documentId)
      retained.set(entry.documentId, {
        ...entry,
        document: entry.document === null ? null : Uint8Array.from(entry.document),
      })
    }
    if (store.visitKeptEntries !== undefined) {
      await store.visitKeptEntries(collect)
    } else {
      for (const entry of await store.keptEntries()) collect(entry)
    }
    for (const entry of newest.values()) await applyEntryLocally(engine, indexName, entry)
    await saveWithinWork()
  }

  return {
    position: () => position,
    received: () => received,

    recover: () =>
      work.run(async () => {
        position = await store.readPosition()
        if (position !== null && !(await holdsIndex(engine, indexName))) {
          position = null
          await store.writePosition(null)
        }
        queue.reset(await store.queuedWrites())
        keptCount = 0
        unsaved = 0
        received = position === null ? [] : [...position.seqNos]
        deferred.clear()
        unappliedThrough.clear()
        if (position !== null) await recoverKept(position)
        else await store.clearKeptEntries()
        await reapplyQueue()
      }),

    async keep(partitionId, entries) {
      await work.run(async () => {
        const last = received[partitionId]
        if (last === undefined) return
        const fresh = entries.filter(entry => entry.seqNo > last)
        const newest = fresh[fresh.length - 1]
        if (newest === undefined) return
        await store.keepEntries(fresh)
        keptCount += fresh.length
        const keptThrough = Math.max(newest.seqNo, unappliedThrough.get(partitionId) ?? 0)
        unappliedThrough.set(partitionId, keptThrough)
        for (const entry of fresh) {
          unsaved += entryBytes(entry)
          if (queue.holdsDocument(entry.documentId)) deferred.set(entry.documentId, entry)
          else await applyEntryLocally(engine, indexName, entry)
        }
        received[partitionId] = newest.seqNo
        if (newest.seqNo === keptThrough) unappliedThrough.delete(partitionId)
      })
      scheduleFlush()
    },

    async settleUploaded(sequences) {
      await work.run(async () => {
        const settled = queue.documentsCoveredBy(sequences)
        for (const documentId of settled) {
          const entry = deferred.get(documentId)
          if (entry !== undefined) await applyEntryLocally(engine, indexName, entry)
        }
        await context.makeDurable()
        await store.removeWrites(sequences)
        queue.remove(sequences)
        for (const documentId of settled) deferred.delete(documentId)
        await saveWithinWork()
      })
      scheduleFlush()
    },

    forgetDeferred(documentId) {
      deferred.delete(documentId)
    },

    async beginAdoption() {
      await saveWithinWork()
      const previous = position
      if (previous !== null) await store.writePosition(null)
      position = null
      return previous
    },

    async resumePrevious(previous) {
      if (previous !== null) await store.writePosition(previous)
      position = previous
    },

    async adopt(next) {
      cancelFlush()
      deferred.clear()
      unappliedThrough.clear()
      await reapplyQueue()
      await context.makeDurable()
      await store.clearKeptEntries()
      keptCount = 0
      await store.writePosition(next)
      position = { epoch: next.epoch, seqNos: [...next.seqNos] }
      received = [...next.seqNos]
      unsaved = 0
      await store.clearDownload()
    },

    reapplyQueue,

    save: () => work.run(saveWithinWork),

    reached(heads) {
      return (
        heads.length === received.length && heads.every((head, partitionId) => (received[partitionId] ?? -1) >= head)
      )
    },

    setFlushThreshold(windowBytes) {
      flushThreshold = Math.max(1, Math.min(KEPT_ENTRY_FLUSH_BYTES, Math.floor(windowBytes / 2)))
    },

    setAcknowledge(next) {
      acknowledge = next
    },

    cancelFlush,

    unsavedBytes: () => unsaved,
  }
}
