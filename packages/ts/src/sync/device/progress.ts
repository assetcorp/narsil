import type { AnyDocument } from '../../types/schema'
import { KEPT_ENTRY_FLUSH_BYTES, KEPT_ENTRY_FLUSH_IDLE_MS, KEPT_ENTRY_OVERHEAD_BYTES } from './constants'
import type { DeviceContext } from './context'
import { applyEntryLocally, applyWriteLocally, documentOfEntry, holdsIndex, newestByDocument } from './local-writes'
import type { DevicePosition, KeptEntry, QueuedWrite } from './types'

export interface Progress {
  position(): DevicePosition | null
  received(): readonly number[]
  recover(): Promise<void>
  keep(partitionId: number, entries: readonly KeptEntry[]): Promise<void>
  settleUploaded(sequences: readonly number[]): Promise<void>
  withUploads<T>(writes: readonly QueuedWrite[], task: () => Promise<T>): Promise<T>
  settleRefused(
    write: QueuedWrite,
    serverDocument: AnyDocument | null,
    confirmedSnapshot: number | undefined,
  ): Promise<{ serverDocument: AnyDocument | null } | { catchUpFrom: number }>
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
  let snapshotGeneration = 0
  let uploading: {
    writes: readonly QueuedWrite[]
    requestedAt: DevicePosition | null
    snapshotCopies: Map<string, AnyDocument | null>
  } | null = null
  let flushThreshold = KEPT_ENTRY_FLUSH_BYTES
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  let acknowledge: ((seqNos: readonly number[]) => void) | null = null
  const deferred = new Map<string, KeptEntry>()
  const pendingEntries = new Map<number, Set<number>>()

  function cancelFlush(): void {
    if (flushTimer !== null) clearTimeout(flushTimer)
    flushTimer = null
  }

  async function compact(): Promise<void> {
    if (keptCount === deferred.size || pendingEntries.size > 0) return
    if (deferred.size === 0) await store.clearKeptEntries()
    else if (store.replaceKeptEntries !== undefined) await store.replaceKeptEntries([...deferred.values()])
    else return
    keptCount = deferred.size
  }

  async function savePosition(forceDurable = false): Promise<void> {
    cancelFlush()
    if (unsaved > 0 || forceDurable) await context.makeDurable()
    if (position === null || unsaved === 0) return
    const next = { epoch: position.epoch, seqNos: [...received] }
    await store.writePosition(next)
    position = next
    unsaved = 0
    acknowledge?.(next.seqNos)
  }

  async function saveWithinWork(): Promise<void> {
    await savePosition()
    await compact()
  }

  function defer(entry: KeptEntry): void {
    const previous = deferred.get(entry.documentId)
    if (previous !== undefined && previous.seqNo >= entry.seqNo) return
    deferred.set(entry.documentId, {
      ...entry,
      document: entry.document === null ? null : Uint8Array.from(entry.document),
    })
  }

  function flush(): void {
    work.run(saveWithinWork).catch(error => {
      context.report(error)
      scheduleFlush(true)
    })
  }

  function scheduleFlush(retry = false): void {
    if (context.stopped() || (!retry && unsaved === 0)) return
    if (!retry && unsaved >= flushThreshold) {
      cancelFlush()
      flush()
      return
    }
    if (flushTimer !== null) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      flush()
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
        const kept = await store.keptEntries()
        keptCount = kept.length
        deferred.clear()
        pendingEntries.clear()
        unsaved = 0
        received = position === null ? [] : [...position.seqNos]
        const saved = position?.seqNos ?? []
        for (const entry of kept) {
          const last = saved[entry.partitionId]
          if (last === undefined || entry.seqNo <= last) continue
          let pending = pendingEntries.get(entry.partitionId)
          if (pending === undefined) {
            pending = new Set()
            pendingEntries.set(entry.partitionId, pending)
          }
          pending.add(entry.seqNo)
        }
        for (const [partitionId, pending] of pendingEntries) {
          let last = saved[partitionId] ?? 0
          while (pending.delete(last + 1)) last++
          received[partitionId] = last
          if (pending.size === 0) pendingEntries.delete(partitionId)
        }
        for (const entry of newestByDocument(kept).values()) {
          const last = saved[entry.partitionId]
          if (last === undefined) continue
          if (queue.holdsDocument(entry.documentId)) defer(entry)
          else if (entry.seqNo > last) await applyEntryLocally(engine, indexName, entry)
          if (entry.seqNo <= last) continue
          unsaved += entryBytes(entry)
        }
        if (unsaved > 0) await saveWithinWork()
        else await compact()
        await reapplyQueue()
      }),

    async keep(partitionId, entries) {
      try {
        await work.run(async () => {
          const last = received[partitionId]
          if (last === undefined) return
          const fresh = entries.filter(entry => entry.seqNo > last)
          if (fresh.length === 0) return
          const pending = pendingEntries.get(partitionId) ?? new Set<number>()
          const kept = fresh.filter(
            entry =>
              !pending.has(entry.seqNo) &&
              (store.replaceKeptEntries !== undefined || queue.holdsDocument(entry.documentId)),
          )
          if (kept.length > 0) {
            await store.keepEntries(kept)
            for (const entry of kept) pending.add(entry.seqNo)
            pendingEntries.set(partitionId, pending)
            keptCount += kept.length
          }
          for (const entry of fresh) {
            if (queue.holdsDocument(entry.documentId)) defer(entry)
            else await applyEntryLocally(engine, indexName, entry)
            received[partitionId] = entry.seqNo
            unsaved += entryBytes(entry)
            if (pending.delete(entry.seqNo) && pending.size === 0) pendingEntries.delete(partitionId)
          }
        })
      } finally {
        scheduleFlush()
      }
    },

    async settleUploaded(sequences) {
      await work.run(async () => {
        const settled = queue.settledDocuments(sequences)
        for (const documentId of settled) {
          const entry = deferred.get(documentId)
          if (entry !== undefined) await applyEntryLocally(engine, indexName, entry)
        }
        await savePosition(true)
        await store.removeWrites(sequences)
        queue.remove(sequences)
        for (const documentId of settled) deferred.delete(documentId)
        await compact()
      })
      scheduleFlush()
    },

    async withUploads(writes, task) {
      await work.run(async () => {
        const requestedAt = position === null ? null : { epoch: position.epoch, seqNos: [...received] }
        uploading = { writes, requestedAt, snapshotCopies: new Map() }
      })
      try {
        return await task()
      } finally {
        uploading = null
      }
    },

    settleRefused: (write, serverDocument, confirmedSnapshot) =>
      work.run(async () => {
        const replace = !queue.hasLaterWrite(write)
        if (replace) {
          const requestedAt = uploading?.requestedAt
          const entry = deferred.get(write.documentId)
          const fromSnapshot = uploading?.snapshotCopies.get(write.documentId)
          const fromFeed =
            entry !== undefined &&
            (fromSnapshot !== undefined ||
              requestedAt?.epoch !== position?.epoch ||
              entry.seqNo > (requestedAt?.seqNos[entry.partitionId] ?? -1))
          if (fromFeed || fromSnapshot !== undefined) {
            if (confirmedSnapshot !== snapshotGeneration) return { catchUpFrom: snapshotGeneration }
            if (fromFeed) {
              serverDocument = entry.document === null ? null : await documentOfEntry(engine, indexName, entry.document)
            } else if (fromSnapshot !== undefined) {
              serverDocument = fromSnapshot
            }
          }
          await applyWriteLocally(engine, indexName, { ...write, document: serverDocument })
        }
        await savePosition(true)
        const sequences = queue.coveredBy(write)
        await store.removeWrites(sequences)
        queue.remove(sequences)
        if (replace) deferred.delete(write.documentId)
        flush()
        return { serverDocument }
      }),

    async adopt(next) {
      cancelFlush()
      snapshotGeneration++
      const active = uploading
      if (active !== null) {
        active.snapshotCopies.clear()
        for (const write of active.writes) {
          const copy = await engine.get(indexName, write.documentId, { document: { vectors: true } })
          active.snapshotCopies.set(write.documentId, copy ?? null)
        }
      }
      deferred.clear()
      pendingEntries.clear()
      keptCount = 0
      await reapplyQueue()
      await context.makeDurable()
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
