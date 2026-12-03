import { ErrorCodes, NarsilError } from '../../../errors'
import type { DirectoryLock } from '../../../persistence/durability/directory-lock'
import {
  type AppendHandle,
  createDurableDirectory,
  type DurableDirectory,
} from '../../../persistence/durability/durable-filesystem'
import { loadMessagePack } from '../../../serialization/msgpack-code'
import { QUEUE_COMPACTION_BYTES } from '../constants'
import type { DeviceSyncStore, KeptEntry, SavedDownload } from '../types'
import { openFilesystemDownload, reopenDownload } from './filesystem-download'
import { frameOf, readFrames, visitFileFrames } from './frames'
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
  let queueHandle = queueLog.handle
  let queueFileBytes = await queueHandle.size()
  let keptHandle: AppendHandle | null = null
  let checkedKeptTail = false
  const download = await openFilesystemDownload(directory)
  let closed = false

  function liveQueueBytes(): number {
    let total = 0
    for (const bytes of queue.recordBytes.values()) total += bytes
    return total
  }

  async function compactQueue(): Promise<void> {
    const frames = [frameOf(encodeQueueRecord({ type: 'next', sequence: queue.nextSequence }))]
    for (const write of [...queue.writes.values()].sort((a, b) => a.sequence - b.sequence)) {
      frames.push(frameOf(encodeQueueRecord({ type: 'write', write })))
    }
    await queueHandle.close()
    await directory.atomicWrite(QUEUE_KEY, frames)
    queueHandle = await directory.appendHandle(QUEUE_KEY)
    queueFileBytes = await queueHandle.size()
  }

  async function closeKept(): Promise<void> {
    const handle = keptHandle
    keptHandle = null
    await handle?.close()
  }

  async function visitKept(visit?: (entry: KeptEntry) => void): Promise<void> {
    const read = directory.readRange?.bind(directory)
    if (read === undefined) throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'The device store needs ranged file reads')
    keptHandle ??= await directory.appendHandle(KEPT_KEY)
    const size = await keptHandle.size()
    const clean = await visitFileFrames(
      size,
      (at, length) => read(KEPT_KEY, at, length),
      payload => {
        if (visit === undefined) return
        for (const entry of decodeKeptEntries(payload)) visit(entry)
      },
    )
    if (clean < size) await keptHandle.truncate(clean)
    checkedKeptTail = true
  }

  function guarded<T>(task: () => Promise<T>): Promise<T> {
    return serial.run(async () => {
      if (closed) throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'The device sync store is closed')
      return task()
    })
  }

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
        await appendDurably(queueHandle, [frame])
        queue.nextSequence += 1
        queue.writes.set(queued.sequence, queued)
        queue.recordBytes.set(queued.sequence, frame.byteLength)
        queueFileBytes += frame.byteLength
        return queued
      }),

    queuedWrites: () => guarded(async () => [...queue.writes.values()].sort((a, b) => a.sequence - b.sequence)),

    removeWrites: sequences =>
      guarded(async () => {
        const present = sequences.filter(sequence => queue.writes.has(sequence))
        if (present.length === 0) return
        const frame = frameOf(encodeQueueRecord({ type: 'removed', sequences: present }))
        await appendDurably(queueHandle, [frame])
        queueFileBytes += frame.byteLength
        for (const sequence of present) {
          queue.writes.delete(sequence)
          queue.recordBytes.delete(sequence)
        }
        if (queueFileBytes > QUEUE_COMPACTION_BYTES && liveQueueBytes() * 2 < queueFileBytes) await compactQueue()
      }),

    keepEntries: entries =>
      guarded(async () => {
        if (entries.length === 0) return
        if (!checkedKeptTail) await visitKept()
        keptHandle ??= await directory.appendHandle(KEPT_KEY)
        await appendDurably(keptHandle, [frameOf(encodeKeptEntries(entries))])
      }),

    keptEntries: () =>
      guarded(async () => {
        const kept: KeptEntry[] = []
        await visitKept(entry => kept.push(entry))
        return kept
      }),

    visitKeptEntries: visit => guarded(() => visitKept(visit)),

    clearKeptEntries: () =>
      guarded(async () => {
        await closeKept()
        await directory.remove(KEPT_KEY)
        checkedKeptTail = true
      }),

    replaceKeptEntries: entries =>
      guarded(async () => {
        const frames = entries.map(entry => frameOf(encodeKeptEntries([entry])))
        await closeKept()
        await directory.atomicWrite(KEPT_KEY, frames)
        checkedKeptTail = true
      }),

    appendDownload: (entityTag, offset, chunk, totalBytes) =>
      guarded(() => download.append(entityTag, offset, chunk, totalBytes)),

    readDownload: () => guarded(async () => download.read()),

    clearDownload: () => guarded(() => download.clear()),

    close: () =>
      serial.run(async () => {
        if (closed) return
        closed = true
        await Promise.allSettled([queueHandle.close(), closeKept(), download.close()])
        await lock?.release()
      }),
  }
}
