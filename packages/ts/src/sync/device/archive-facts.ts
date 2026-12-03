import { ClientErrorCodes, ErrorCodes, isNarsilError, NarsilError } from '../../errors'
import { loadStorageCode } from '../../persistence/storage-code'
import type { ByteSource } from '../../types/byte-source'
import { isSyncEpoch } from '../epoch'
import type { DeviceSyncAnalysis } from './types'

export interface ArchiveFacts {
  archiveBytes: number
  epoch: string
  seqNos: number[]
  analysis: DeviceSyncAnalysis
}

class FactsComplete {}
class IncompletePrefix {}

function unusable(detail: string): NarsilError {
  return new NarsilError(ClientErrorCodes.CLIENT_INVALID_RESPONSE, `The sync snapshot is unusable: ${detail}`)
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export async function readArchiveFacts(source: ByteSource): Promise<ArchiveFacts | null> {
  const {
    createByteReader,
    decodeIndexConfiguration,
    manifestFileRefs,
    readSnapshotArchive,
    tarEnd,
    tarEntryHeaders,
    tarPadding,
  } = await loadStorageCode()
  const input = createByteReader(source)
  let archiveBytes = 0
  const reader = {
    ...input,
    async readExactly(length: number) {
      const bytes = await input.readExactly(length)
      if ((bytes?.byteLength ?? 0) < length) throw new IncompletePrefix()
      archiveBytes += length
      return bytes
    },
  }
  const read: { config: Record<string, unknown> | null; seqNos: number[] | null } = { config: null, seqNos: null }
  try {
    await readSnapshotArchive(reader, {
      async config(bytes) {
        try {
          read.config = { ...(await decodeIndexConfiguration(bytes)) }
        } catch (error) {
          if (isNarsilError(error) && error.code === ErrorCodes.CONFIG_INVALID) throw unusable(error.message)
          throw error
        }
      },
      async manifest(manifest, sourceIndexName) {
        const found = new Array<number>(manifest.checkpoint.length).fill(-1)
        for (const entry of manifest.checkpoint) {
          if (entry.partitionId >= found.length || found[entry.partitionId] !== -1) {
            throw unusable('its manifest names a partition twice or skips one')
          }
          found[entry.partitionId] = entry.lastSeqNo
        }
        read.seqNos = found
        for (const file of manifestFileRefs(manifest)) {
          const name = file.key.slice(sourceIndexName.length + 1)
          for (const header of tarEntryHeaders(name, file.bytes)) archiveBytes += header.byteLength
          archiveBytes += file.bytes + tarPadding(file.bytes).byteLength
        }
        archiveBytes += tarEnd().byteLength
        throw new FactsComplete()
      },
      async file() {
        throw unusable('a file comes before its manifest')
      },
    })
  } catch (error) {
    if (error instanceof IncompletePrefix) return null
    if (!(error instanceof FactsComplete)) throw error
  } finally {
    await reader.close()
  }
  const { config, seqNos } = read
  if (config === null || seqNos === null) throw unusable('it holds no configuration or no manifest')
  if (!isSyncEpoch(config.syncEpoch)) throw unusable('its configuration holds no sync epoch')
  const language = optionalString(config.language)
  if (language === undefined) throw unusable('its configuration holds no language')
  const tokenizer = optionalString(config.tokenizer)
  const stopWords = optionalString(config.stopWords)
  const analysisRevision = optionalString(config.analysisRevision)
  return {
    archiveBytes,
    epoch: config.syncEpoch,
    seqNos,
    analysis: {
      language,
      ...(tokenizer !== undefined ? { tokenizer } : {}),
      ...(stopWords !== undefined ? { stopWords } : {}),
      ...(analysisRevision !== undefined ? { analysisRevision } : {}),
    },
  }
}
