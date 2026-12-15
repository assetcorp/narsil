import {
  compareCodePoints,
  DEFAULT_BM25_B,
  DEFAULT_BM25_K1,
  DEFAULT_VECTOR_METRIC,
  defaultQuantizationFor,
  flattenSchema,
  rulesOfStoredSynonyms,
  VERSION,
} from '#platform/storage-host'
import type {
  IndexEmbeddingMetadata,
  IndexMetadata,
  PendingAnalysisMetadata,
  StoredChangesSetting,
  StoredQuerySuggestions,
  StoredSyncSetting,
} from '../types/internal'
import type { BM25FieldParams, PartitionConfig, ScoringMode, VectorIndexConfig } from '../types/schema'
import type { SynonymRule } from '../types/synonyms'
import type { IndexRegistryEntry } from './core'

export interface MetadataConfig {
  indexUuid?: string
  heldPartitions?: number[]
  documentCount: number
  savedBytes?: number
  partitionCount: number
  schema: Record<string, string>
  language: string
  k1: number
  b: number
  bm25Fields?: Record<string, BM25FieldParams>
  embedding?: IndexEmbeddingMetadata
  surfaceForms?: boolean
  analysisRevision?: string
  arrayPositionGap?: number
  tokenizer?: string
  stopWords?: string
  stopWordList?: string[]
  foldMarks?: boolean
  analysisGeneration?: number
  pendingAnalysis?: PendingAnalysisMetadata
  partitionLimits?: PartitionConfig
  defaultScoring?: ScoringMode
  trackPositions?: boolean
  textStorage?: 'memory' | 'disk'
  strict?: boolean
  returnVectors?: boolean
  required?: string[]
  vectorPromotion?: VectorIndexConfig
  patternValueLimit?: number
  synonyms?: SynonymRule[]
  sync?: StoredSyncSetting
  syncActive?: boolean
  syncEpoch?: string
  changes?: StoredChangesSetting
  querySuggestions?: StoredQuerySuggestions
}

const VECTOR_TYPE = /^vector\[(\d+)\]$/

function vectorFieldsOf(
  schema: Record<string, string>,
  promotion: VectorIndexConfig | undefined,
): IndexMetadata['vectorFields'] | null {
  const fields: NonNullable<IndexMetadata['vectorFields']> = {}
  for (const [fieldPath, type] of Object.entries(schema)) {
    const match = VECTOR_TYPE.exec(type)
    if (match === null) continue
    const dimension = Number(match[1])
    fields[fieldPath] = {
      dimension,
      metric: promotion?.hnswConfig?.metric ?? DEFAULT_VECTOR_METRIC,
      quantization: promotion?.quantization ?? defaultQuantizationFor(dimension),
    }
  }
  return Object.keys(fields).length === 0 ? null : fields
}

export function metadataFromConfig(
  indexName: string,
  config: MetadataConfig,
  partitionCount: number | undefined,
  documentCount?: number,
  savedBytes?: number,
): IndexMetadata {
  const metadata: IndexMetadata = {
    indexName,
    schema: config.schema,
    language: config.language,
    partitionCount: partitionCount ?? config.partitionCount,
    bm25Params: {
      k1: config.k1,
      b: config.b,
      ...(config.bm25Fields !== undefined ? { fields: config.bm25Fields } : {}),
    },
    createdAt: Date.now(),
    engineVersion: VERSION,
  }
  metadata.documentCount = documentCount ?? config.documentCount
  const recordedSavedBytes = savedBytes ?? config.savedBytes
  if (recordedSavedBytes !== undefined) metadata.savedBytes = recordedSavedBytes
  const vectorFields = vectorFieldsOf(config.schema, config.vectorPromotion)
  if (vectorFields !== null) {
    metadata.vectorFields = vectorFields
  }
  if (config.embedding) {
    metadata.embedding = config.embedding
  }
  if (config.surfaceForms !== undefined) {
    metadata.surfaceForms = config.surfaceForms
  }
  if (config.analysisRevision !== undefined) {
    metadata.analysisRevision = config.analysisRevision
  }
  if (config.arrayPositionGap !== undefined) {
    metadata.arrayPositionGap = config.arrayPositionGap
  }
  if (config.tokenizer !== undefined) {
    metadata.tokenizer = config.tokenizer
  }
  if (config.stopWords !== undefined) {
    metadata.stopWords = config.stopWords
  }
  if (config.stopWordList !== undefined) {
    metadata.stopWordList = config.stopWordList
  }
  if (config.foldMarks !== undefined) {
    metadata.foldMarks = config.foldMarks
  }
  if (config.analysisGeneration !== undefined) {
    metadata.analysisGeneration = config.analysisGeneration
  }
  if (config.pendingAnalysis !== undefined) {
    metadata.pendingAnalysis = config.pendingAnalysis
  }
  if (config.partitionLimits !== undefined) {
    metadata.partitionLimits = config.partitionLimits
  }
  if (config.defaultScoring !== undefined) {
    metadata.defaultScoring = config.defaultScoring
  }
  if (config.trackPositions !== undefined) {
    metadata.trackPositions = config.trackPositions
  }
  if (config.textStorage !== undefined) {
    metadata.textStorage = config.textStorage
  }
  if (config.strict !== undefined) {
    metadata.strict = config.strict
  }
  if (config.returnVectors !== undefined) {
    metadata.returnVectors = config.returnVectors
  }
  if (config.required !== undefined) {
    metadata.required = config.required
  }
  if (config.vectorPromotion !== undefined) {
    metadata.vectorPromotion = config.vectorPromotion
  }
  if (config.patternValueLimit !== undefined) {
    metadata.patternValueLimit = config.patternValueLimit
  }
  if (config.indexUuid !== undefined) {
    metadata.indexUuid = config.indexUuid
  }
  if (config.synonyms !== undefined) {
    metadata.synonyms = config.synonyms
  }
  if (config.heldPartitions !== undefined) {
    metadata.heldPartitions = config.heldPartitions
  }
  if (config.sync !== undefined) metadata.sync = config.sync
  if (config.syncActive !== undefined) metadata.syncActive = config.syncActive
  if (config.syncEpoch !== undefined) metadata.syncEpoch = config.syncEpoch
  if (config.changes !== undefined) metadata.changes = config.changes
  if (config.querySuggestions !== undefined) metadata.querySuggestions = config.querySuggestions
  return metadata
}

export function metadataConfigOf(entry: IndexRegistryEntry): MetadataConfig {
  const embedding = entry.config.embedding
    ? {
        fields: entry.config.embedding.fields,
        ...(entry.config.embedding.dimensions !== undefined ? { dimensions: entry.config.embedding.dimensions } : {}),
        ...(entry.embeddingAdapterName !== null ? { adapter: entry.embeddingAdapterName } : {}),
      }
    : undefined
  return {
    ...(entry.indexUuid !== null ? { indexUuid: entry.indexUuid } : {}),
    ...(entry.heldPartitions !== null ? { heldPartitions: entry.heldPartitions } : {}),
    documentCount: entry.documentCount,
    savedBytes: entry.savedBytes,
    partitionCount: entry.partitionCount,
    schema: flattenSchema(entry.config.schema) as Record<string, string>,
    language: entry.language.name,
    k1: entry.config.bm25?.k1 ?? DEFAULT_BM25_K1,
    b: entry.config.bm25?.b ?? DEFAULT_BM25_B,
    ...(entry.config.bm25?.fields !== undefined ? { bm25Fields: entry.config.bm25.fields } : {}),
    ...(embedding !== undefined ? { embedding } : {}),
    surfaceForms: entry.config.surfaceForms !== false,
    ...(entry.analysisRevision !== null ? { analysisRevision: entry.analysisRevision } : {}),
    ...(entry.arrayPositionGap !== null ? { arrayPositionGap: entry.arrayPositionGap } : {}),
    ...(typeof entry.config.tokenizer === 'string' ? { tokenizer: entry.config.tokenizer } : {}),
    ...(typeof entry.config.stopWords === 'string' ? { stopWords: entry.config.stopWords } : {}),
    ...(entry.config.stopWords instanceof Set
      ? { stopWordList: [...entry.config.stopWords].sort(compareCodePoints) }
      : {}),
    ...(typeof entry.config.foldMarks === 'boolean' ? { foldMarks: entry.config.foldMarks } : {}),
    ...(entry.analysisGeneration > 0 ? { analysisGeneration: entry.analysisGeneration } : {}),
    ...(entry.pendingAnalysis !== null ? { pendingAnalysis: entry.pendingAnalysis } : {}),
    ...(entry.config.partitions !== undefined ? { partitionLimits: entry.config.partitions } : {}),
    ...(entry.config.defaultScoring !== undefined ? { defaultScoring: entry.config.defaultScoring } : {}),
    ...(entry.config.trackPositions !== undefined ? { trackPositions: entry.config.trackPositions } : {}),
    ...(entry.config.textStorage !== undefined ? { textStorage: entry.config.textStorage } : {}),
    ...(entry.config.strict !== undefined ? { strict: entry.config.strict } : {}),
    ...(entry.config.returnVectors !== undefined ? { returnVectors: entry.config.returnVectors } : {}),
    ...(entry.config.required !== undefined ? { required: entry.config.required } : {}),
    ...(entry.config.vectorPromotion !== undefined ? { vectorPromotion: entry.config.vectorPromotion } : {}),
    ...(entry.config.patternValueLimit !== undefined ? { patternValueLimit: entry.config.patternValueLimit } : {}),
    ...(entry.synonyms !== null ? { synonyms: rulesOfStoredSynonyms(entry.synonyms) } : {}),
    ...syncMetadataOf(entry),
    ...(entry.querySuggestions !== null ? { querySuggestions: entry.querySuggestions } : {}),
  }
}

function syncMetadataOf(
  entry: IndexRegistryEntry,
): Pick<MetadataConfig, 'sync' | 'syncActive' | 'syncEpoch' | 'changes'> {
  const { sync, changes } = entry
  if (sync === null && changes === null) return {}
  return {
    ...(sync === null
      ? {}
      : {
          sync: {
            enabled: true,
            ...(sync.historyMaxAgeMs !== undefined ? { historyMaxAgeMs: sync.historyMaxAgeMs } : {}),
            ...(sync.historyMaxBytes !== undefined ? { historyMaxBytes: sync.historyMaxBytes } : {}),
          },
          syncActive: sync.active,
        }),
    syncEpoch: sync?.epoch ?? changes?.epoch,
    ...(changes === null
      ? {}
      : {
          changes: {
            enabled: true,
            ...(changes.previousDocument ? { previousDocument: true } : {}),
            ...(changes.historyMaxAgeMs !== undefined ? { historyMaxAgeMs: changes.historyMaxAgeMs } : {}),
            ...(changes.historyMaxBytes !== undefined ? { historyMaxBytes: changes.historyMaxBytes } : {}),
          },
        }),
  }
}

export function durableMetadataConfigOf(entry: IndexRegistryEntry): MetadataConfig {
  const terms = metadataConfigOf(entry)
  const durable = entry.durableAnalysis
  if (durable === null) return terms
  const {
    language,
    tokenizer,
    stopWords,
    stopWordList,
    foldMarks,
    analysisRevision: _analysisRevision,
    arrayPositionGap: _arrayPositionGap,
    analysisGeneration: _analysisGeneration,
    ...rest
  } = terms
  return {
    ...rest,
    language: durable.language,
    ...(durable.tokenizer !== undefined ? { tokenizer: durable.tokenizer } : {}),
    ...(durable.stopWords !== undefined ? { stopWords: durable.stopWords } : {}),
    ...(durable.stopWordList !== undefined ? { stopWordList: durable.stopWordList } : {}),
    ...(durable.foldMarks !== undefined ? { foldMarks: durable.foldMarks } : {}),
    ...(durable.analysisRevision !== null ? { analysisRevision: durable.analysisRevision } : {}),
    ...(durable.arrayPositionGap !== null ? { arrayPositionGap: durable.arrayPositionGap } : {}),
    ...(durable.generation > 0 ? { analysisGeneration: durable.generation } : {}),
    pendingAnalysis: {
      generation: entry.analysisGeneration,
      language,
      ...(tokenizer !== undefined ? { tokenizer } : {}),
      ...(stopWords !== undefined ? { stopWords } : {}),
      ...(stopWordList !== undefined ? { stopWordList } : {}),
      ...(foldMarks !== undefined ? { foldMarks } : {}),
    },
  }
}

export function indexMetadataOf(indexName: string, entry: IndexRegistryEntry, partitionCount: number): IndexMetadata {
  return metadataFromConfig(indexName, metadataConfigOf(entry), partitionCount)
}
