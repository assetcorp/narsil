import type { FilterExpression, Narsil, SchemaDefinition } from '@delali/narsil'
import { ErrorCodes, isNarsilError, type NarsilClient } from '@delali/narsil/client'
import {
  applyWrite,
  describeConflicts,
  type IndexLayout,
  IndexWriteQueue,
  idsMatching,
  LayoutCache,
  METADATA_FIELD,
  readStoredRecords,
  removeIds,
  removeMatching,
  requireDimension,
  requireIds,
  requireIndexName,
  requireMaxRequestBytes,
  requireMetadata,
  requireMetric,
  requireRecordCount,
  requireVector,
  searchNearest,
  storedMetadata,
  type VectorStoreTarget,
  vectorIndexDefinition,
  vectorRecord,
  vectorStoreTargetOf,
} from '@delali/narsil-vector-store-shared'
import {
  type CreateIndexParams,
  type DeleteIndexParams,
  type DeleteVectorParams,
  type DeleteVectorsParams,
  type DescribeIndexParams,
  type IndexStats,
  MastraVector,
  type QueryResult,
  type QueryVectorParams,
  type UpdateVectorParams,
  type UpsertVectorParams,
  validateTopK,
  validateUpsertInput,
} from '@mastra/core/vector'
import { DEFAULT_TOP_K, STORE_NAME } from './constants'
import { failure, refusal } from './errors'
import { isEmptyFilter, NarsilFilterTranslator, type NarsilVectorFilter, selectionOf } from './filter'
import { metadataConflictsOf, metadataSchemaOf, storeMetadataSchemaOf } from './metadata-schema'

/**
 * Settings for {@link NarsilVector}.
 *
 * @public
 */
export interface NarsilVectorConfig {
  /** Mastra registers the store under this id. */
  id: string
  /** The store keeps its indexes in this engine from `createNarsil()`, or on the server behind this client from `createNarsilClient()`. */
  narsil: Narsil | NarsilClient
  /**
   * Every index that the store creates declares these metadata keys, with
   * their Narsil field types, so that a filter can test them. The store always
   * declares `thread_id` and `resource_id` as `verbatim`, because Mastra's
   * memory filters by them, unless this gives either key another type.
   */
  metadataSchema?: SchemaDefinition
  /**
   * The store sends at most this many bytes of JSON in one request, so that a
   * server with at least this body limit accepts every write, delete, and read.
   * Defaults to 4 MiB, and the least it accepts is 64 KiB.
   */
  maxRequestBytes?: number
}

/**
 * What {@link NarsilVector.createIndex} accepts beyond Mastra's index settings.
 *
 * @public
 */
export interface NarsilCreateIndexParams extends CreateIndexParams {
  /**
   * The index declares each metadata key that a filter tests, with its Narsil
   * field type, such as `{ source: 'verbatim', page: 'number' }`. A filter on
   * an undeclared key fails with `SEARCH_INVALID_FIELD`, while the store keeps
   * every metadata key whether or not it is declared.
   */
  metadataSchema?: SchemaDefinition
  /** The index declares each of these metadata keys as `verbatim` text, unless `metadataSchema` gives it another type. Mastra's memory passes `thread_id` and `resource_id` here. */
  metadataIndexes?: string[]
}

/**
 * A Mastra vector store that keeps each index in Narsil, either in an engine
 * inside the agent's process or on a Narsil server through the client.
 *
 * The store keeps each vector's metadata under one `metadata` field, and it
 * calls the vector field after the index's metric, such as `vector_cosine`,
 * so that the index records how to compare its vectors. When Narsil refuses
 * part of a write, the store undoes the rest, so the index holds what it held
 * before the call.
 *
 * @public
 */
export class NarsilVector extends MastraVector<NarsilVectorFilter> {
  readonly #target: VectorStoreTarget
  readonly #layouts: LayoutCache
  readonly #writes = new IndexWriteQueue()
  readonly #maxRequestBytes: number
  readonly #metadataSchema: SchemaDefinition
  readonly #filters = new NarsilFilterTranslator()

  /**
   * Builds the store without contacting Narsil.
   *
   * @param config - The store's id, the engine or client, the metadata keys
   * that every index declares, and the request size.
   * @throws A `MastraError` when `narsil` is neither an engine nor a client,
   * when `metadataSchema` is not a plain object, or when `maxRequestBytes` is
   * below 64 KiB.
   */
  constructor({ id, narsil, metadataSchema, maxRequestBytes }: NarsilVectorConfig) {
    super({ id })
    try {
      this.#target = vectorStoreTargetOf(narsil)
      this.#metadataSchema = storeMetadataSchemaOf(metadataSchema)
      this.#maxRequestBytes = requireMaxRequestBytes(maxRequestBytes)
    } catch (error) {
      throw failure('CONSTRUCT', error, { id })
    }
    this.#layouts = new LayoutCache(this.#target)
  }

  /**
   * Creates an index for vectors of one dimension. When an index of that name
   * already exists with the same dimension, it keeps that index and logs a
   * warning for a different metric, a missing metadata key, or another key type.
   *
   * @param params - The index name, the dimension, the metric (`cosine` by
   * default), and the metadata keys that filters test.
   */
  async createIndex(params: NarsilCreateIndexParams): Promise<void> {
    const { indexName } = params
    try {
      const name = requireIndexName(indexName)
      const dimension = requireDimension(params.dimension)
      const metric = requireMetric(params.metric)
      const metadataSchema = metadataSchemaOf(params, this.#metadataSchema)
      await this.#writes.enqueue(name, async () => {
        try {
          await this.#target.createIndex(name, vectorIndexDefinition(dimension, metric, metadataSchema))
          this.#layouts.forget(name)
        } catch (error) {
          if (!isNarsilError(error) || error.code !== ErrorCodes.INDEX_ALREADY_EXISTS) throw error
          await this.#layouts.fresh(name)
          await this.validateExistingIndex(name, dimension, metric)
          await this.#warnOfUndeclaredKeys(name, metadataSchema)
        }
      })
    } catch (error) {
      throw failure('CREATE_INDEX', error, { indexName: String(indexName) })
    }
  }

  /**
   * Lists every index of the engine or server.
   *
   * @returns The index names.
   */
  async listIndexes(): Promise<string[]> {
    try {
      return (await this.#target.listIndexes()).map(index => index.name)
    } catch (error) {
      throw failure('LIST_INDEXES', error, {})
    }
  }

  /**
   * Reads an index's dimension, metric, and vector count.
   *
   * @param params - The index to describe.
   * @returns The index's figures.
   */
  async describeIndex({ indexName }: DescribeIndexParams): Promise<IndexStats> {
    try {
      const layout = await this.#layouts.fresh(requireIndexName(indexName))
      return { dimension: layout.dimension, count: layout.documentCount, metric: layout.metric }
    } catch (error) {
      throw failure('DESCRIBE_INDEX', error, { indexName: String(indexName) })
    }
  }

  /**
   * Drops an index and every vector in it. Dropping an index that doesn't
   * exist does nothing.
   *
   * @param params - The index to drop.
   */
  async deleteIndex({ indexName }: DeleteIndexParams): Promise<void> {
    try {
      const name = requireIndexName(indexName)
      await this.#writes.enqueue(name, async () => {
        this.#layouts.forget(name)
        try {
          await this.#target.dropIndex(name)
        } catch (error) {
          if (!isNarsilError(error) || error.code !== ErrorCodes.INDEX_NOT_FOUND) throw error
        }
      })
    } catch (error) {
      throw failure('DELETE_INDEX', error, { indexName: String(indexName) })
    }
  }

  /**
   * Writes vectors with their metadata, replacing any vector that has the same
   * id. It checks every vector against the index's dimension before it writes
   * any of them, and it undoes the whole call when Narsil refuses part of it.
   *
   * @param params - The index, up to 10,000 vectors, their metadata and ids,
   * and an optional `deleteFilter` whose matches it removes in the same call.
   * @returns The id of each vector, generated where `ids` leaves it out.
   */
  async upsert(params: UpsertVectorParams<NarsilVectorFilter>): Promise<string[]> {
    const { indexName, vectors, metadata, ids, deleteFilter, sparseVectors } = params
    validateUpsertInput(STORE_NAME, vectors, metadata, ids)
    if (sparseVectors !== undefined && sparseVectors.length > 0) {
      throw refusal('UPSERT', 'SPARSE_VECTORS', 'Narsil stores dense vectors alone, so remove sparseVectors', {
        indexName: String(indexName),
      })
    }
    try {
      const name = requireIndexName(indexName)
      requireRecordCount(vectors.length, 'vectors')
      const removalFilter = selectionOf(this.#filters, deleteFilter, 'removes vectors during an upsert')
      return await this.#writes.enqueue(name, async () => {
        const layout = await this.#layouts.fresh(name)
        const vectorIds = requireIds(ids, vectors.length)
        const records = vectors.map((vector, at) =>
          vectorRecord(vectorIds[at], requireVector(vector, layout, `Vector ${at}`), {
            [METADATA_FIELD]: requireMetadata(metadata?.[at], `Metadata ${at}`),
          }),
        )
        const removals = removalFilter === undefined ? [] : await idsMatching(this.#target, name, removalFilter)
        await applyWrite(this.#target, layout, { records, removals }, this.#maxRequestBytes)
        return vectorIds
      })
    } catch (error) {
      throw failure('UPSERT', error, { indexName: String(indexName) })
    }
  }

  /**
   * Finds the vectors nearest to `queryVector`, best match first. The score is
   * the cosine similarity under `cosine`, the inner product under `dotproduct`,
   * and `1 / (1 + distance)` under `euclidean`.
   *
   * @param params - The index, the query vector, `topK` (10 by default), a
   * metadata filter, and whether each result carries its vector.
   * @returns Each match's id, score, and metadata.
   */
  async query(params: QueryVectorParams<NarsilVectorFilter>): Promise<QueryResult[]> {
    const { indexName, queryVector, topK = DEFAULT_TOP_K, filter, includeVector = false } = params
    if (queryVector === undefined) {
      throw refusal('QUERY', 'MISSING_VECTOR', 'Narsil answers a vector store query from a queryVector, so pass one', {
        indexName: String(indexName),
      })
    }
    validateTopK(STORE_NAME, topK)
    try {
      const name = requireIndexName(indexName)
      const filters = this.#filters.translate(filter)
      const hits = await this.#layouts.withLayout(name, layout =>
        searchNearest(this.#target, layout, {
          vector: queryVector,
          limit: topK,
          ...(filters === undefined ? {} : { filters }),
          includeVector,
          fields: [METADATA_FIELD],
        }),
      )
      return hits.map(hit => ({
        id: hit.id,
        score: hit.score,
        metadata: storedMetadata(hit.fields[METADATA_FIELD]),
        ...(hit.vector === undefined ? {} : { vector: hit.vector }),
      }))
    } catch (error) {
      throw failure('QUERY', error, { indexName: String(indexName) })
    }
  }

  /**
   * Replaces the vector, the metadata, or both, of one vector by id or of every
   * vector that a filter matches. New metadata replaces the old metadata
   * whole. An id that the index lacks, or a filter that matches nothing,
   * changes nothing.
   *
   * @param params - The index, either `id` or a non-empty `filter`, and the update.
   */
  async updateVector(params: UpdateVectorParams<NarsilVectorFilter>): Promise<void> {
    const { indexName, id, filter, update } = params
    const details = { indexName: String(indexName) }
    if (id !== undefined && filter !== undefined) {
      throw refusal('UPDATE_VECTOR', 'MUTUALLY_EXCLUSIVE', 'Pass either id or filter, not both', details)
    }
    if (id === undefined && isEmptyFilter(filter)) {
      throw refusal('UPDATE_VECTOR', 'NO_TARGET', 'Pass an id or a non-empty filter', details)
    }
    if (update?.vector === undefined && update?.metadata === undefined) {
      throw refusal('UPDATE_VECTOR', 'NO_PAYLOAD', 'Pass a vector, metadata, or both to update', details)
    }
    try {
      const name = requireIndexName(indexName)
      const selection = id === undefined ? selectionOf(this.#filters, filter, 'updates vectors') : undefined
      await this.#writes.enqueue(name, async () => {
        const layout = await this.#layouts.fresh(name)
        const vector = update.vector === undefined ? undefined : requireVector(update.vector, layout, 'The new vector')
        const metadata =
          update.metadata === undefined ? undefined : requireMetadata(update.metadata, 'The new metadata')
        const ids = await this.#selectedIds(layout, id, selection)
        const stored = await readStoredRecords(this.#target, layout, ids, this.#maxRequestBytes)
        const records = [...stored.values()].map(record =>
          vectorRecord(
            record.id,
            vector ?? record.vector,
            metadata === undefined ? record.fields : { ...record.fields, [METADATA_FIELD]: metadata },
          ),
        )
        if (records.length > 0) await applyWrite(this.#target, layout, { records, stored }, this.#maxRequestBytes)
      })
    } catch (error) {
      throw failure('UPDATE_VECTOR', error, details)
    }
  }

  /**
   * Removes one vector. Removing an id that the index lacks does nothing.
   *
   * @param params - The index and the vector's id.
   */
  async deleteVector({ indexName, id }: DeleteVectorParams): Promise<void> {
    try {
      const name = requireIndexName(indexName)
      const removed = requireIds([id], 1)
      await this.#writes.enqueue(name, () => removeIds(this.#target, name, removed, this.#maxRequestBytes))
    } catch (error) {
      throw failure('DELETE_VECTOR', error, { indexName: String(indexName) })
    }
  }

  /**
   * Removes vectors by id, or every vector that a non-empty filter matches.
   *
   * @param params - The index, and either `ids` or `filter`.
   */
  async deleteVectors({ indexName, ids, filter }: DeleteVectorsParams<NarsilVectorFilter>): Promise<void> {
    const details = { indexName: String(indexName) }
    if (ids !== undefined && filter !== undefined) {
      throw refusal('DELETE_VECTORS', 'MUTUALLY_EXCLUSIVE', 'Pass either ids or filter, not both', details)
    }
    if (ids !== undefined && ids.length === 0) {
      throw refusal('DELETE_VECTORS', 'EMPTY_IDS', 'Pass at least one id', details)
    }
    if (ids === undefined && isEmptyFilter(filter)) {
      throw refusal('DELETE_VECTORS', 'NO_TARGET', 'Pass ids or a non-empty filter', details)
    }
    try {
      const name = requireIndexName(indexName)
      if (ids !== undefined) {
        const distinct = [...new Set(ids)]
        const unique = requireIds(distinct, distinct.length)
        await this.#writes.enqueue(name, () => removeIds(this.#target, name, unique, this.#maxRequestBytes))
        return
      }
      const selection = selectionOf(this.#filters, filter, 'deletes vectors')
      if (selection === undefined) return
      await this.#writes.enqueue(name, () => removeMatching(this.#target, name, selection, this.#maxRequestBytes))
    } catch (error) {
      throw failure('DELETE_VECTORS', error, details)
    }
  }

  async #selectedIds(
    layout: IndexLayout,
    id: string | undefined,
    selection: FilterExpression | undefined,
  ): Promise<string[]> {
    if (id !== undefined) return requireIds([id], 1)
    if (selection === undefined) return []
    return idsMatching(this.#target, layout.indexName, selection)
  }

  async #warnOfUndeclaredKeys(indexName: string, metadataSchema: SchemaDefinition): Promise<void> {
    const conflicts = await metadataConflictsOf(this.#target, indexName, metadataSchema)
    if (conflicts.length === 0) return
    this.logger?.warn(
      `Index "${indexName}" already exists with other metadata declarations: ${describeConflicts(conflicts)}. Filters follow the index's declarations, so delete and recreate the index to use this store's.`,
    )
  }
}
