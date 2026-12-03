import { readSnapshotMemory } from '#platform/device-sync-memory'
import type { NarsilClient } from '../../client/client'
import type { RequestOptions } from '../../client/options'
import type { SyncSnapshotDownload } from '../../client/sync'
import { ClientErrorCodes, ErrorCodes, isNarsilError, NarsilError } from '../../errors'
import type { SyncSettings } from '../protocol'
import { checkDeviceAnalysis } from './analysis'
import { type ArchiveFacts, readArchiveFacts } from './archive-facts'
import { DOWNLOAD_SAVE_BYTES, SNAPSHOT_MEMORY_PER_ARCHIVE_BYTE } from './constants'
import { holdsIndex } from './local-writes'
import type { DevicePosition, DeviceSyncEngine, DeviceSyncStore, SavedDownload, SnapshotMemoryCheck } from './types'

const RANGE_NOT_SATISFIABLE = 416

export interface SnapshotContext {
  engine: DeviceSyncEngine
  indexName: string
  client: NarsilClient
  store: DeviceSyncStore
  requestOptions(): Promise<RequestOptions>
  chooseSnapshotLoad(check: SnapshotMemoryCheck): Promise<'load' | 'keep'>
  settings: SyncSettings | null
}

export interface DownloadedSnapshot {
  kind: 'downloaded'
  saved: SavedDownload
  facts: ArchiveFacts
  dropOldCopy: boolean
  rebuildAnalysis: boolean
}

export type SnapshotDownloadResult = DownloadedSnapshot | { kind: 'kept' }

async function startDownload(context: SnapshotContext, saved: SavedDownload | null): Promise<SyncSnapshotDownload> {
  const resume = saved === null ? undefined : { offset: saved.byteLength, entityTag: saved.entityTag }
  try {
    return await context.client.syncSnapshot(context.indexName, resume, await context.requestOptions())
  } catch (error) {
    if (resume === undefined || !isNarsilError(error) || error.details.status !== RANGE_NOT_SATISFIABLE) {
      throw error
    }
    await context.store.clearDownload()
    return context.client.syncSnapshot(context.indexName, undefined, await context.requestOptions())
  }
}

async function mustDropOldCopy(context: SnapshotContext, archiveBytes: number): Promise<boolean | 'keep'> {
  if (!(await holdsIndex(context.engine, context.indexName))) return false
  const heap = readSnapshotMemory()
  const requiredBytes = archiveBytes * SNAPSHOT_MEMORY_PER_ARCHIVE_BYTE
  if (heap === null || heap.usedBytes + requiredBytes <= heap.limitBytes) return false
  const choice = await context.chooseSnapshotLoad({
    archiveBytes,
    requiredBytes,
    heapLimitBytes: heap.limitBytes,
    availableBytes: Math.max(0, heap.limitBytes - heap.usedBytes),
  })
  return choice === 'keep' ? 'keep' : true
}

async function saveDownload(context: SnapshotContext, download: SyncSnapshotDownload): Promise<void> {
  let offset = download.offset
  let pending = new Uint8Array(Math.min(DOWNLOAD_SAVE_BYTES, Math.max(0, download.totalBytes - offset)))
  let pendingBytes = 0
  async function flush(): Promise<void> {
    if (pendingBytes === 0) return
    await context.store.appendDownload(download.entityTag, offset, pending.subarray(0, pendingBytes))
    offset += pendingBytes
    pendingBytes = 0
    pending = new Uint8Array(Math.min(DOWNLOAD_SAVE_BYTES, download.totalBytes - offset))
  }
  const reader = download.stream.getReader()
  try {
    if (offset === 0) await context.store.appendDownload(download.entityTag, 0, new Uint8Array(0))
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset + pendingBytes + value.byteLength > download.totalBytes) {
        throw new NarsilError(
          ClientErrorCodes.CLIENT_INVALID_RESPONSE,
          'The server sent more bytes than the snapshot holds',
        )
      }
      for (let at = 0; at < value.byteLength; ) {
        const end = Math.min(value.byteLength, at + pending.length - pendingBytes)
        pending.set(value.subarray(at, end), pendingBytes)
        pendingBytes += end - at
        at = end
        if (pendingBytes === pending.length) await flush()
      }
    }
    await flush()
  } catch (error) {
    await flush().catch(() => undefined)
    await reader.cancel().catch(() => undefined)
    throw error
  } finally {
    reader.releaseLock()
  }
}

function completeDownload(saved: SavedDownload | null, entityTag: string, totalBytes: number): SavedDownload {
  if (saved === null || saved.entityTag !== entityTag || saved.byteLength !== totalBytes) {
    throw new NarsilError(ClientErrorCodes.CLIENT_CONNECTION_FAILED, 'The snapshot download ended early', {
      saved: saved?.byteLength ?? 0,
      totalBytes,
    })
  }
  return saved
}

async function readingArchive<T>(store: DeviceSyncStore, read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (error) {
    if (
      isNarsilError(error) &&
      (error.code === ErrorCodes.PERSISTENCE_LOAD_FAILED ||
        error.code === ErrorCodes.PERSISTENCE_CRC_MISMATCH ||
        error.code === ErrorCodes.ENVELOPE_INVALID_MAGIC ||
        error.code === ErrorCodes.ENVELOPE_VERSION_MISMATCH ||
        error.code === ClientErrorCodes.CLIENT_INVALID_RESPONSE)
    ) {
      await store.clearDownload()
    }
    throw error
  }
}

function savedFacts(store: DeviceSyncStore, saved: SavedDownload | null): Promise<ArchiveFacts | null> {
  if (saved === null) return Promise.resolve(null)
  return readingArchive(store, () => readArchiveFacts(saved.chunks()))
}

export async function downloadPublishedSnapshot(context: SnapshotContext): Promise<SnapshotDownloadResult> {
  const checkAnalysis = context.engine.checkDeviceAnalysis?.bind(context.engine) ?? checkDeviceAnalysis
  if (context.settings !== null) await checkAnalysis(context.indexName, context.settings)
  let saved = await context.store.readDownload()
  let facts = await savedFacts(context.store, saved)
  let dropOldCopy: boolean | 'keep'
  if (saved !== null && facts?.archiveBytes === saved.byteLength) {
    dropOldCopy = await mustDropOldCopy(context, saved.byteLength)
  } else {
    const download = await startDownload(context, saved)
    try {
      dropOldCopy = await mustDropOldCopy(context, download.totalBytes)
      if (dropOldCopy !== 'keep') {
        const samePrefix = saved?.entityTag === download.entityTag && download.offset > 0
        await saveDownload(context, download)
        saved = completeDownload(await context.store.readDownload(), download.entityTag, download.totalBytes)
        if (!samePrefix) facts = null
      }
    } finally {
      await download.stream.cancel().catch(() => undefined)
    }
  }
  if (dropOldCopy === 'keep' || saved === null) return { kind: 'kept' }
  facts ??= await savedFacts(context.store, saved)
  if (facts === null) {
    await context.store.clearDownload()
    throw new NarsilError(ClientErrorCodes.CLIENT_INVALID_RESPONSE, 'The snapshot ended before its manifest')
  }
  const rebuildAnalysis = await checkAnalysis(context.indexName, facts.analysis)
  return { kind: 'downloaded', saved, facts, dropOldCopy, rebuildAnalysis }
}

export async function restoreDownloadedSnapshot(
  context: SnapshotContext,
  downloaded: DownloadedSnapshot,
): Promise<DevicePosition> {
  if (downloaded.dropOldCopy && (await holdsIndex(context.engine, context.indexName))) {
    await context.engine.dropIndex(context.indexName)
  }
  const { saved } = downloaded
  await readingArchive(context.store, () =>
    saved.directory !== undefined && context.engine.restoreDeviceFile !== undefined
      ? context.engine.restoreDeviceFile(context.indexName, saved.directory, saved.entityTag, saved.byteLength)
      : context.engine.restore(context.indexName, saved.chunks()),
  )
  if (downloaded.rebuildAnalysis) await context.engine.rebuildAnalysis(context.indexName)
  await context.store.clearKeptEntries()
  return { epoch: downloaded.facts.epoch, seqNos: downloaded.facts.seqNos }
}
