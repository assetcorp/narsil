import type { Narsil } from '@delali/narsil'
import type { PhoneNarsil } from './types'

const forwarded = [
  'createIndex',
  'dropIndex',
  'listIndexes',
  'getStats',
  'getPartitionStats',
  'get',
  'getMultiple',
  'has',
  'countDocuments',
  'listDocuments',
  'query',
  'multiQuery',
  'preflight',
  'suggest',
  'rebuildAnalysis',
  'restore',
  'importDocumentExport',
  'checkpoint',
  'clear',
  'rebalance',
  'updatePartitionConfig',
  'getMemoryStats',
  'compactVectors',
  'optimizeVectors',
  'vectorMaintenanceStatus',
  'open',
  'close',
  'insert',
  'insertBatch',
  'remove',
  'removeBatch',
  'update',
  'updateBatch',
  'waitForWrites',
  'updateSynonyms',
  'getSynonyms',
  'changeAnalysis',
  'updateBM25',
] as const satisfies readonly (keyof Narsil & keyof PhoneNarsil)[]

export const STREAMED_METHODS = [
  'snapshot',
  'exportDocuments',
  'snapshotToFile',
  'exportDocumentsToFile',
  'restoreFromFile',
  'restoreDeviceFile',
  'checkDeviceAnalysis',
  'importDocumentExportFromFile',
] as const

export type ForwardedMethod = (typeof forwarded)[number]
export type StreamedMethod = (typeof STREAMED_METHODS)[number]
export type EngineMethod = ForwardedMethod | StreamedMethod | 'shutdown'

type LocalMethod = 'on' | 'off' | 'fetchSnapshot'
type MissingMethod = Exclude<keyof PhoneNarsil, EngineMethod | LocalMethod>
export const FORWARDED_METHODS: MissingMethod extends never ? typeof forwarded : never = forwarded
