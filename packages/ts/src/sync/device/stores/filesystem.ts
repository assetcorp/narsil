import { ErrorCodes, NarsilError } from '../../../errors'
import type { DirectoryLock } from '../../../persistence/durability/directory-lock'
import {
  type AppendHandle,
  createDurableDirectory,
  type DurableDirectory,
} from '../../../persistence/durability/durable-filesystem'
import { loadMessagePack } from '../../../serialization/msgpack-code'
import { QUEUE_COMPACTION_BYTES, QUEUE_COMPACTION_RETRY_MS } from '../constants'
import type { DeviceSyncStore, KeptEntry, SavedDownload } from '../types'
import { openFilesystemDownload, reopenDownload } from './filesystem-download'
import { frameOf, readFrames } from './frames'
import {
  decodeKeptEntries,
  decodePosition,
  encodeKeptEntries,
  encodePosition,
  encodeQueueRecord,
  replayQueue,
} from './records'
import { createSerial } from './serial'

const POSITION_KEY = 'position'
const QUEUE_KEY = 'queue.log'
const KEPT_KEY = 'kept.log'

/**
 * The settings of {@link createFilesystemDeviceStore}.
 *
 * @public
 */
export interface FilesystemDeviceStoreConfig {
  /** The store keeps its files in this directory, which it creates where it is missing and locks while it is open. */
  directory: string
}

interface FramedLog {
  handle: AppendHandle
  payloads: Uint8Array[]
}

/**
 * Opens a saved snapshot for reading on the engine's runtime while its filesystem store holds the directory lock.
 *
 * @param directory - The directory of the open store.
 * @param entityTag - The entity tag from the saved download.
 * @param byteLength - The length of the completed download.
 * @returns The saved download, which reads its files in chunks.
 * @internal
 */
export async function readFilesystemSnapshot(
  directory: string,
  entityTag: string,
  byteLength: number,
): Promise<SavedDownload> {
  await loadMessagePack()
  return reopenDownload(createDurableDirectory(directory), entityTag, byteLength)
}

async function openFramedLog(directory: DurableDirectory, key: string): Promise<FramedLog> {
  const bytes = (await directory.read(key)) ?? new Uint8Array(0)
  const { payloads, cleanLength } = readFrames(bytes)
  const handle = await directory.appendHandle(key)
  if (cleanLength !== bytes.byteLength) await handle.truncate(cleanLength)
  return { handle, payloads }
}

async function appendDurably(handle: AppendHandle, frames: readonly Uint8Array[]): Promise<void> {
  const before = await handle.size()
  try {
    for (const frame of frames) await handle.append(frame)
    await handle.sync()
  } catch (error) {
    await handle.truncate(before).catch(() => undefined)
    throw error
  }
}

/**
 * Opens a store that keeps a synced device's queue, kept feed entries, position, and snapshot download in files, for
 * an app on React Native or a runtime with `node:fs`, such as Node.js or Electron.
 *
 * Each write reaches the disk through `fsync` before its promise resolves, and the store drops a record that a crash
 * cut short when it next opens. Only one store may hold the directory open at a time.
 *
 * @param config - The directory that holds the files.
 * @returns The open store, which {@link DeviceSyncStore.close} releases.
 * @public
 */
export async function createFilesystemDeviceStore(config: FilesystemDeviceStoreConfig): Promise<DeviceSyncStore> {
  if (typeof config.directory !== 'string' || config.directory.trim().length === 0) {
    throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'The device sync store needs a directory')
  }
  await loadMessagePack()
  const directory = createDurableDirectory(config.directory)
  const lock: DirectoryLock | null = (await directory.lock?.()) ?? null
  try {
    return await openStore(directory, lock)
  } catch (error) {
    await lock?.release().catch(() => undefined)
    throw error
  }
}

async function openStore(directory: DurableDirectory, lock: DirectoryLock | null): Promise<DeviceSyncStore> {
  const serial = createSerial()
  const queueLog = await openFramedLog(directory, QUEUE_KEY)
  const queue = replayQueue(queueLog.payloads)
  let queueHandle: AppendHandle | null = queueLog.handle
  let queueFileBytes = await queueHandle.size()
  let compactionTimer: ReturnType<typeof setTimeout> | null = null
  const keptLog = await openFramedLog(directory, KEPT_KEY)
  let keptHandle: AppendHandle | null = keptLog.handle
  const download = await openFilesystemDownload(directory)
  let closed = false

  function liveQueueBytes(): number {
    let total = 0
    for (const bytes of queue.recordBytes.values()) total += bytes
    return total
  }

  function needsQueueCompaction(): boolean {
    return queueFileBytes > QUEUE_COMPACTION_BYTES && liveQueueBytes() * 2 < queueFileBytes
  }

  async function appendQueue(frame: Uint8Array): Promise<void> {
    queueHandle ??= await directory.appendHandle(QUEUE_KEY)
    await appendDurably(queueHandle, [frame])
    queueFileBytes += frame.byteLength
  }

  async function compactQueue(): Promise<void> {
    if (closed || !needsQueueCompaction()) return
    const frames = [frameOf(encodeQueueRecord({ type: 'next', sequence: queue.nextSequence }))]
    for (const write of [...queue.writes.values()].sort((a, b) => a.sequence - b.sequence)) {
      frames.push(frameOf(encodeQueueRecord({ type: 'write', write })))
    }
    const handle = queueHandle
    queueHandle = null
    await handle?.close()
    await directory.atomicWrite(QUEUE_KEY, frames)
    queueFileBytes = frames.reduce((bytes, frame) => bytes + frame.byteLength, 0)
  }

  function scheduleCompaction(delayMs = 0): void {
    if (closed || compactionTimer !== null || !needsQueueCompaction()) return
    compactionTimer = setTimeout(() => {
      serial.run(compactQueue).then(
        () => {
          compactionTimer = null
        },
        () => {
          compactionTimer = null
          scheduleCompaction(QUEUE_COMPACTION_RETRY_MS)
        },
      )
    }, delayMs)
  }

  function guarded<T>(task: () => Promise<T>): Promise<T> {
    return serial.run(async () => {
      if (closed) throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'The device sync store is closed')
      return task()
    })
  }

  async function closeKept(): Promise<void> {
    await keptHandle?.close()
    keptHandle = null
  }

  scheduleCompaction()
  return {
    readPosition: () =>
      guarded(async () => {
        const bytes = await directory.read(POSITION_KEY)
        return bytes === null ? null : decodePosition(bytes)
      }),

    writePosition: position =>
      guarded(async () => {
        if (position === null) {
          await directory.remove(POSITION_KEY)
        } else {
          await directory.atomicWrite(POSITION_KEY, encodePosition(position))
        }
      }),

    appendWrite: write =>
      guarded(async () => {
        const queued = { sequence: queue.nextSequence, documentId: write.documentId, document: write.document }
        const frame = frameOf(encodeQueueRecord({ type: 'write', write: queued }))
        await appendQueue(frame)
        queue.nextSequence += 1
        queue.writes.set(queued.sequence, queued)
        queue.recordBytes.set(queued.sequence, frame.byteLength)
        return queued
      }),

    queuedWrites: () => guarded(async () => [...queue.writes.values()].sort((a, b) => a.sequence - b.sequence)),

    removeWrites: sequences =>
      guarded(async () => {
        const present = sequences.filter(sequence => queue.writes.has(sequence))
        if (present.length === 0) return
        const frame = frameOf(encodeQueueRecord({ type: 'removed', sequences: present }))
        await appendQueue(frame)
        for (const sequence of present) {
          queue.writes.delete(sequence)
          queue.recordBytes.delete(sequence)
        }
        scheduleCompaction()
      }),

    keepEntries: entries =>
      guarded(async () => {
        if (entries.length === 0) return
        keptHandle ??= await directory.appendHandle(KEPT_KEY)
        await appendDurably(keptHandle, [frameOf(encodeKeptEntries(entries))])
      }),

    keptEntries: () =>
      guarded(async () => {
        const bytes = (await directory.read(KEPT_KEY)) ?? new Uint8Array(0)
        const kept: KeptEntry[] = []
        for (const payload of readFrames(bytes).payloads) kept.push(...decodeKeptEntries(payload))
        return kept
      }),

    clearKeptEntries: () =>
      guarded(async () => {
        await closeKept()
        await directory.remove(KEPT_KEY)
      }),

    replaceKeptEntries: entries =>
      guarded(async () => {
        const frames = entries.map(entry => frameOf(encodeKeptEntries([entry])))
        await closeKept()
        await directory.atomicWrite(KEPT_KEY, frames)
      }),

    appendDownload: (entityTag, offset, chunk) => guarded(() => download.append(entityTag, offset, chunk)),

    readDownload: () => guarded(async () => download.read()),

    clearDownload: () => guarded(() => download.clear()),

    close: () =>
      serial.run(async () => {
        if (closed) return
        closed = true
        if (compactionTimer !== null) clearTimeout(compactionTimer)
        await Promise.allSettled([queueHandle?.close(), closeKept(), download.close()])
        await lock?.release()
      }),
  }
}
