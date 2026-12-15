import { ARRAY_POSITION_GAP } from '../core/constants'
import { requirePartialWordSearchFor } from '../core/partition/partial-words/registry'
import { requirePatternSearchFor } from '../core/pattern-index/registry'
import { isEmptySynonymSet } from '../core/synonyms/registry'
import { ErrorCodes, NarsilError } from '../errors'
import { getLanguage } from '../languages/registry'
import { loadRestoreQueue } from '../narsil/restore-queue-code'
import {
  validateEmbeddingConfig,
  validateRegisteredAdapter,
  validateRequiredFieldsInSchema,
} from '../schema/embedding-validator'
import {
  requireCreatableSchema,
  validateSchema,
  validateTextStorage,
  validateVectorPromotion,
  validateVectorStorage,
} from '../schema/validator'
import { validateBM25Params } from '../search/bm25-params'
import { loadMessagePack } from '../serialization/msgpack-code'
import type { EmbeddingAdapter } from '../types/adapters'
import type { NarsilConfig } from '../types/config'
import type { StoredQuerySuggestions } from '../types/internal'
import type { IndexConfig } from '../types/schema'
import { loadSchemaCodeFor } from '../workers/schema-code'
import type { EngineCore, IndexRegistryEntry } from './core'
import { configurationWithinSizeLimit } from './snapshot/index-configuration'
import { emitSyncChange } from './sync-notify'
import { prepareConfiguredSynonyms, withoutSynonyms } from './synonym-sets'
import {
  requireSurfaceFormsForPartialFields,
  validateBooleanOnlySettings,
  validateIndexName,
  validatePartitionConfig,
  validatePatternValueLimit,
} from './validation'
import { getVectorFieldPaths } from './vector-fields'

async function runLifecycleHook(
  core: EngineCore,
  hookName: 'onIndexCreate' | 'onIndexDrop',
  context: { indexName: string; config: IndexConfig },
): Promise<void> {
  try {
    await core.pluginRegistry.runHook(hookName, context)
  } catch (err) {
    console.warn(`${hookName} plugin hook error:`, err instanceof Error ? err.message : String(err))
  }
}

export type EmbeddingAdapterBinding = 'required' | 'deferred'

export interface IndexCreationOptions {
  indexUuid?: string
  adapterBinding?: EmbeddingAdapterBinding
  appliesCreationLimits?: boolean
  querySuggestions?: StoredQuerySuggestions
}

export async function announceIndexCreated(core: EngineCore, name: string, config: IndexConfig): Promise<void> {
  await runLifecycleHook(core, 'onIndexCreate', { indexName: name, config })
}

export async function announceIndexDropped(core: EngineCore, name: string, config: IndexConfig): Promise<void> {
  await runLifecycleHook(core, 'onIndexDrop', { indexName: name, config })
}

export async function createEngineIndex(
  core: EngineCore,
  config: NarsilConfig | undefined,
  name: string,
  requestedConfig: IndexConfig,
  creation: IndexCreationOptions = {},
): Promise<void> {
  const { indexUuid, adapterBinding = 'required', appliesCreationLimits = false } = creation
  const loadingSchemaCode = loadSchemaCodeFor(requestedConfig.schema, requestedConfig.tokenizer)
  if (loadingSchemaCode !== null) await loadingSchemaCode
  core.guardShutdown()
  validateIndexName(name)
  if (core.indexRegistry.has(name)) {
    throw new NarsilError(ErrorCodes.INDEX_ALREADY_EXISTS, `Index "${name}" already exists`, { indexName: name })
  }
  const schema = validateSchema(requestedConfig.schema)
  if (appliesCreationLimits) requireCreatableSchema(schema)
  const configured = schema === requestedConfig.schema ? requestedConfig : { ...requestedConfig, schema }
  const indexConfig = { ...withoutSynonyms(configured) }
  if (indexConfig.embedding) indexConfig.embedding = { ...indexConfig.embedding }
  requirePatternSearchFor(schema)
  requirePartialWordSearchFor(schema)
  validatePatternValueLimit(indexConfig.patternValueLimit)
  validateBooleanOnlySettings(indexConfig)
  requireSurfaceFormsForPartialFields(schema, indexConfig.surfaceForms)
  validateVectorPromotion(indexConfig.vectorPromotion)
  validateVectorStorage(indexConfig.vectorPromotion, core.filesystemDurability)
  validateTextStorage(indexConfig.textStorage, core.filesystemDurability)
  if (indexConfig.bm25 !== undefined) {
    validateBM25Params(
      indexConfig.bm25,
      schema,
      ErrorCodes.CONFIG_INVALID,
      appliesCreationLimits ? 'settable' : 'stored',
    )
  }
  if (indexConfig.partitions) {
    validatePartitionConfig(indexConfig.partitions)
  }
  if (core.durability) {
    if (indexConfig.tokenizer !== undefined && typeof indexConfig.tokenizer !== 'string') {
      throw new NarsilError(
        ErrorCodes.CONFIG_INVALID,
        `Index "${name}" cannot use a tokenizer instance while durability is configured, because a checkpoint persists no code. Register it with registerTokenizer and pass its name`,
        { indexName: name },
      )
    }
    if (typeof indexConfig.stopWords === 'function') {
      throw new NarsilError(
        ErrorCodes.CONFIG_INVALID,
        `Index "${name}" cannot use a stop word function while durability is configured, because a checkpoint persists no code. Register it with registerStopWords and pass its name`,
        { indexName: name },
      )
    }
  }
  if (indexConfig.required?.length) {
    validateRequiredFieldsInSchema(indexConfig.required, indexConfig.schema)
  }
  let resolvedEmbeddingAdapter: EmbeddingAdapter | null = null
  let embeddingAdapterName: string | null = null
  if (indexConfig.embedding) {
    const { adapter } = indexConfig.embedding
    if (typeof adapter === 'string') {
      embeddingAdapterName = adapter
      resolvedEmbeddingAdapter = core.embeddingAdapters.get(adapter) ?? null
    } else {
      resolvedEmbeddingAdapter = adapter ?? config?.embedding ?? null
    }
    if (!resolvedEmbeddingAdapter && adapterBinding === 'required') {
      throw new NarsilError(
        ErrorCodes.EMBEDDING_CONFIG_INVALID,
        typeof adapter === 'string'
          ? `Embedding adapter "${adapter}" is not registered on this engine`
          : 'Set an embedding adapter on the index or instance',
        { adapter: embeddingAdapterName, available: [...core.embeddingAdapters.keys()] },
      )
    }
    validateEmbeddingConfig(indexConfig.embedding, schema, resolvedEmbeddingAdapter)
  }
  const language = getLanguage(indexConfig.language ?? 'english')
  const sizing = appliesCreationLimits ? configurationWithinSizeLimit(indexConfig, language) : null
  if (sizing !== null) await sizing
  if (!isEmptySynonymSet(configured.synonyms)) await loadMessagePack()
  const synonyms = prepareConfiguredSynonyms(configured, language, appliesCreationLimits)
  await core.querySuggestionHooks?.beforeCreate(name)
  if (embeddingAdapterName !== null && indexConfig.embedding) {
    const current = core.embeddingAdapters.get(embeddingAdapterName)
    if (current && current !== resolvedEmbeddingAdapter) {
      validateEmbeddingConfig(indexConfig.embedding, schema, current)
      resolvedEmbeddingAdapter = current
    }
  }
  core.executor.createIndex(name, indexConfig, language, false, synonyms?.lookup ?? null)
  core.indexRegistry.set(name, {
    config: indexConfig,
    language,
    embeddingAdapter: resolvedEmbeddingAdapter,
    embeddingAdapterName,
    vectorFieldPaths: getVectorFieldPaths(indexConfig.schema),
    indexUuid: indexUuid ?? null,
    heldPartitions: null,
    documentCount: 0,
    partitionCount: indexConfig.partitions?.maxPartitions ?? 1,
    analysisRevision: language.revision,
    arrayPositionGap: ARRAY_POSITION_GAP,
    synonyms: synonyms?.encoded ?? null,
    analysisGeneration: 0,
    pendingAnalysis: null,
    durableAnalysis: null,
    sync: null,
    changes: null,
    querySuggestions: creation.querySuggestions ?? null,
  })
  await core.indexState.registerOpen(name)
  if (core.durability) {
    await core.durability.manager.persistMetadata(name)
  }
  await runLifecycleHook(core, 'onIndexCreate', { indexName: name, config: indexConfig })
}

export async function dropEngineIndex(core: EngineCore, name: string): Promise<void> {
  core.guardShutdown()
  const entry = core.requireIndex(name)
  const changeRecorded = (): boolean => entry.pendingAnalysis !== null || entry.durableAnalysis !== null
  const abandonChange = async (): Promise<void> => {
    await (await loadRestoreQueue()).abandonChangeOf(core, name)
  }
  if (changeRecorded()) await abandonChange()
  await core.indexState.drop(name, async () => {
    await core.querySuggestionHooks?.beforeDrop(name)
    await core.analysisRebuild.abandon(name)
    if (changeRecorded()) await abandonChange()
    await core.orchestrator.closeIndex(name)
    if (core.durability) {
      try {
        await core.durability.manager.removeIndex(name)
      } catch (error) {
        await core.orchestrator.openIndex(name).catch(() => undefined)
        throw error
      }
    }
    if (core.executor.getManager(name) !== undefined) await core.executor.dropIndex(name)
    core.indexRegistry.delete(name)
    core.watermarkNotifier.forget(name)
    core.analysisRebuild.clearStale(name)
    if (entry.sync !== null || entry.changes !== null)
      emitSyncChange(core.indexRegistry, { kind: 'dropped', indexName: name })
  })
  await core.querySuggestionHooks?.afterDrop(name)
  await runLifecycleHook(core, 'onIndexDrop', { indexName: name, config: entry.config })
}

export function registerEngineEmbeddingAdapter(core: EngineCore, name: string, adapter: EmbeddingAdapter): void {
  core.guardShutdown()
  validateRegisteredAdapter(name, adapter)
  const affected: IndexRegistryEntry[] = []
  for (const registry of [core.indexRegistry, core.restoringBindings]) {
    if (!registry) continue
    for (const [indexName, entry] of registry) {
      if (entry.embeddingAdapterName !== name || !entry.config.embedding) continue
      try {
        validateEmbeddingConfig(entry.config.embedding, entry.config.schema, adapter)
      } catch (err) {
        if (err instanceof NarsilError) {
          throw new NarsilError(
            err.code,
            `Cannot bind embedding adapter "${name}" to index "${indexName}": ${err.message}`,
            {
              indexName,
              adapter: name,
            },
          )
        }
        throw err
      }
      affected.push(entry)
    }
  }
  core.embeddingAdapters.set(name, adapter)
  for (const entry of affected) {
    entry.embeddingAdapter = adapter
  }
}
