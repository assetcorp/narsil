import { readSnapshotMemory } from '#platform/device-sync-memory'
import type { Transport } from '../../client/http'
import type { RequestOptions } from '../../client/options'
import { downloadSyncSnapshot, type SyncSnapshotDownload } from '../../client/sync'
import { ClientErrorCodes, ErrorCodes, isNarsilError, NarsilError } from '../../errors'
import type { SyncSettings } from '../protocol'
import { checkDeviceAnalysis } from './analysis'
import { type ArchiveFacts, type ArchivePrefix, readArchivePrefix } from './archive-facts'
import { DOWNLOAD_SAVE_BYTES, SNAPSHOT_CONFIG_PREFIX_BYTES, SNAPSHOT_MEMORY_PER_ARCHIVE_BYTE } from './constants'
import { holdsIndex } from './local-writes'
import type { DevicePosition, DeviceSyncEngine, DeviceSyncStore, SavedDownload, SnapshotMemoryCheck } from './types'

const RANGE_NOT_SATISFIABLE = 416

export interface SnapshotContext {
  engine: DeviceSyncEngine
  indexName: string
  transport: Transport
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

async function startDownload(context: SnapshotContext, saved: SavedDownload | null, endExclusive: number | undefined) {
  const range = { offset: saved?.byteLength ?? 0, entityTag: saved?.entityTag, endExclusive }
  try {
    return await downloadSyncSnapshot(context.transport, context.indexName, range, await context.requestOptions())
  } catch (error) {
    if (saved !== null && isNarsilError(error) && error.details.status === RANGE_NOT_SATISFIABLE) {
      await context.store.clearDownload()
    }
    throw error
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

async function saveDownload(context: SnapshotContext, download: SyncSnapshotDownload, end: number): Promise<void> {
  let offset = download.offset
  let pending = new Uint8Array(Math.min(DOWNLOAD_SAVE_BYTES, end - offset))
  let pendingBytes = 0
  async function flush(): Promise<void> {
    if (pendingBytes === 0) return
    await context.store.appendDownload(download.entityTag, offset, pending.subarray(0, pendingBytes))
    offset += pendingBytes
    pendingBytes = 0
    pending = new Uint8Array(Math.min(DOWNLOAD_SAVE_BYTES, end - offset))
  }
  const reader = download.stream.getReader()
  try {
    if (offset === 0) await context.store.appendDownload(download.entityTag, 0, new Uint8Array(0))
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset + pendingBytes + value.byteLength > end) {
        throw new NarsilError(
          ClientErrorCodes.CLIENT_INVALID_RESPONSE,
          'The server sent more bytes than the requested snapshot range holds',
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

export async function downloadPublishedSnapshot(context: SnapshotContext): Promise<SnapshotDownloadResult> {
  const checkAnalysis = context.engine.checkDeviceAnalysis?.bind(context.engine) ?? checkDeviceAnalysis
  if (context.settings !== null) await checkAnalysis(context.indexName, context.settings)
  let saved = await context.store.readDownload()
  let totalBytes: number | undefined
  let dropOldCopy: boolean | 'keep' | undefined
  let rebuildAnalysis: boolean | undefined
  for (;;) {
    const local = saved
    const prefix: ArchivePrefix =
      local === null
        ? { analysis: null, neededBytes: SNAPSHOT_CONFIG_PREFIX_BYTES, facts: null }
        : await readingArchive(context.store, () => readArchivePrefix(local.chunks()))
    if (prefix.analysis !== null && rebuildAnalysis === undefined) {
      try {
        rebuildAnalysis = await checkAnalysis(context.indexName, prefix.analysis)
      } catch (error) {
        if (isNarsilError(error) && error.code === ClientErrorCodes.SYNC_ANALYSIS_UNAVAILABLE) {
          await context.store.clearDownload()
        }
        throw error
      }
    }
    if (local !== null && prefix.facts?.archiveBytes === local.byteLength && rebuildAnalysis !== undefined) {
      if (totalBytes !== undefined && local.byteLength !== totalBytes) {
        await context.store.clearDownload()
        throw new NarsilError(ClientErrorCodes.CLIENT_INVALID_RESPONSE, 'The snapshot length differs from its manifest')
      }
      dropOldCopy ??= await mustDropOldCopy(context, local.byteLength)
      if (dropOldCopy === 'keep') return { kind: 'kept' }
      return { kind: 'downloaded', saved: local, facts: prefix.facts, dropOldCopy, rebuildAnalysis }
    }
    if (local !== null && local.byteLength === totalBytes) {
      await context.store.clearDownload()
      throw new NarsilError(ClientErrorCodes.CLIENT_INVALID_RESPONSE, 'The snapshot ended before its declared contents')
    }
    if (rebuildAnalysis !== undefined && totalBytes !== undefined && dropOldCopy === undefined) {
      dropOldCopy = await mustDropOldCopy(context, totalBytes)
      if (dropOldCopy === 'keep') return { kind: 'kept' }
    }
    let endExclusive: number | undefined
    if (prefix.analysis === null) endExclusive = prefix.neededBytes
    else if (totalBytes === undefined && local !== null) endExclusive = local.byteLength + 1
    const download = await startDownload(context, local, endExclusive)
    try {
      if (local !== null && (download.entityTag !== local.entityTag || download.offset !== local.byteLength)) {
        await context.store.clearDownload()
        throw new NarsilError(
          ClientErrorCodes.CLIENT_CONNECTION_FAILED,
          'The published snapshot changed during the download',
        )
      }
      totalBytes = download.totalBytes
      const end = Math.min(endExclusive ?? download.totalBytes, download.totalBytes)
      await saveDownload(context, download, end)
      saved = completeDownload(await context.store.readDownload(), download.entityTag, end)
    } finally {
      await download.stream.cancel().catch(() => undefined)
    }
  }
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
