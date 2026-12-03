import { ClientErrorCodes, ErrorCodes, isNarsilError, NarsilError } from '../../errors'
import { loadStorageCode } from '../../persistence/storage-code'
import type { ByteSource } from '../../types/byte-source'
import { isSyncEpoch } from '../epoch'

import type { DeviceSyncAnalysis } from './types'

export interface ArchiveFacts {
  epoch: string
  seqNos: number[]
  analysis: DeviceSyncAnalysis
}

class FactsComplete {}

function unusable(detail: string): NarsilError {
  return new NarsilError(ClientErrorCodes.CLIENT_INVALID_RESPONSE, `The sync snapshot is unusable: ${detail}`)
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export async function readArchiveFacts(source: ByteSource): Promise<ArchiveFacts> {
  const { createByteReader, decodeIndexConfiguration, readSnapshotArchive } = await loadStorageCode()
  const reader = createByteReader(source)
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
      async manifest(manifest) {
        const found = new Array<number>(manifest.checkpoint.length).fill(-1)
        for (const entry of manifest.checkpoint) {
          if (entry.partitionId >= found.length || found[entry.partitionId] !== -1) {
            throw unusable('its manifest names a partition twice or skips one')
          }
          found[entry.partitionId] = entry.lastSeqNo
        }
        read.seqNos = found
        throw new FactsComplete()
      },
      async file() {
        throw unusable('a file comes before its manifest')
      },
    })
  } catch (error) {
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
