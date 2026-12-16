import type { Narsil, SchemaDefinition } from '@delali/narsil'
import { ErrorCodes, isNarsilError, type NarsilClient, NarsilError } from '@delali/narsil/client'
import {
  applyWrite,
  CONTENT_FIELD,
  type IndexLayout,
  IndexWriteQueue,
  LayoutCache,
  METADATA_FIELD,
  type NearestHit,
  plannedLayout,
  removeIds,
  removeMatching,
  requireIds,
  requireIndexName,
  requireLimit,
  requireMaxRequestBytes,
  requireMetadataSchema,
  requireMetric,
  requireRecordCount,
  requireSelectiveFilter,
  searchNearest,
  storedMetadata,
  type VectorStoreTarget,
  vectorIndexDefinition,
  vectorStoreTargetOf,
} from '@delali/narsil-vector-store-shared'
import { Document, type DocumentInterface } from '@langchain/core/documents'
import type { EmbeddingsInterface } from '@langchain/core/embeddings'
import { maximalMarginalRelevance } from '@langchain/core/utils/math'
import { type MaxMarginalRelevanceSearchOptions, VectorStore } from '@langchain/core/vectorstores'
import { DEFAULT_MMR_FETCH_K, DEFAULT_MMR_LAMBDA, VECTOR_STORE_TYPE } from './constants'
import { requireMatchingEmptyIndex, type StoreSettings } from './empty-index'
import { type NarsilMetadataFilter, storedFilterOf } from './filter'
import { dimensionOfFirst, documentRecords, idsOfDocuments } from './records'

/**
 * Settings for {@link NarsilVectorStore}.
 *
 * @public
 */
export interface NarsilVectorStoreArgs {
  /** The store keeps its index in this engine from `createNarsil()`, or on the server behind this client from `createNarsilClient()`. */
  narsil: Narsil | NarsilClient
  /** The store reads and writes the index of this name, and creates it on the first write when it doesn't exist. */
  indexName: string
  /** A new index compares vectors this way, `cosine` by default. An existing index keeps the metric that it was created with. */
  metric?: 'cosine' | 'euclidean' | 'dotproduct'
  /**
   * A new index declares each metadata key that a filter tests, with its
   * Narsil field type, such as `{ source: 'verbatim', page: 'number' }`. A
   * filter on an undeclared key fails with `SEARCH_INVALID_FIELD`, while the
   * store keeps every metadata key whether or not it is declared.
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
 * Options for {@link NarsilVectorStore.addDocuments} and
 * {@link NarsilVectorStore.addVectors}.
 *
 * @public
 */
export interface NarsilAddDocumentOptions {
  /** The store writes each document that has no `id` under the id at the same position in this list. */
  ids?: string[]
}

/**
 * What {@link NarsilVectorStore.delete} removes: the documents with these
 * ids, or every document that a filter matches.
 *
 * @public
 */
export interface NarsilDeleteParams {
  /** The ids of the documents to remove. */
  ids?: string[]
  /** A filter on metadata keys whose matches the store removes. The store refuses a filter that matches every document by its structure alone, such as `{ and: [{}] }`. */
  filter?: NarsilMetadataFilter
}

/**
 * A LangChain.js vector store that keeps documents and their embeddings in a
 * Narsil index, either in an engine inside the app's process or on a
 * Narsil server through the client.
 *
 * Each document keeps its text in a `content` field and its metadata under one
 * `metadata` field, and the vector field takes its name from the index's
 * metric. A document's id replaces any stored document with that id. When
 * Narsil refuses part of a write, the store undoes the rest, so the index
 * holds what it held before the call. A similarity score is the cosine similarity under
 * `cosine`, the inner product under `dotproduct`, and `1 / (1 + distance)`
 * under `euclidean`, so a higher score always means a closer document.
 *
 * @public
 */
export class NarsilVectorStore extends VectorStore {
  /** The filter that searches, retrievers, and deletes take: {@link NarsilMetadataFilter}. */
  declare FilterType: NarsilMetadataFilter

  /** The name of the index that the store reads and writes. */
  readonly indexName: string
  /** The metric that the store gives an index that it creates. */
  readonly metric: NonNullable<NarsilVectorStoreArgs['metric']>

  readonly #target: VectorStoreTarget
  readonly #layouts: LayoutCache
  readonly #writes = new IndexWriteQueue()
  readonly #metadataSchema: SchemaDefinition
  readonly #settings: StoreSettings
  readonly #maxRequestBytes: number

  /**
   * Builds the store without contacting Narsil.
   *
   * @param embeddings - The model that embeds documents and queries.
   * @param args - The engine or client, the index name, and the settings of a new index.
   * @throws A `NarsilError` with `CONFIG_INVALID` for a setting that the store can't use.
   */
  constructor(embeddings: EmbeddingsInterface, args: NarsilVectorStoreArgs) {
    super(embeddings, args)
    if (typeof args !== 'object' || args === null) {
      throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'The vector store needs its settings, with narsil and indexName')
    }
    this.#target = vectorStoreTargetOf(args.narsil)
    this.indexName = requireIndexName(args.indexName)
    this.metric = requireMetric(args.metric)
    this.#metadataSchema = requireMetadataSchema(args.metadataSchema)
    this.#settings = {
      chosenMetric: args.metric === undefined ? undefined : this.metric,
      metadataSchema: this.#metadataSchema,
    }
    this.#maxRequestBytes = requireMaxRequestBytes(args.maxRequestBytes)
    this.#layouts = new LayoutCache(this.#target)
  }

  /**
   * Gives the store type that LangChain records in its serialised form.
   *
   * @returns `narsil`.
   */
  _vectorstoreType(): string {
    return VECTOR_STORE_TYPE
  }

  /**
   * Embeds the documents and writes them. It checks the document count before
   * it embeds anything, so an oversized call costs no embedding.
   *
   * @param documents - Up to 10,000 documents.
   * @param options - The ids of documents that carry no `id`.
   * @returns The id of each document, generated where neither gives one.
   */
  async addDocuments(documents: DocumentInterface[], options?: NarsilAddDocumentOptions): Promise<string[]> {
    if (documents.length === 0) return []
    requireRecordCount(documents.length, 'documents')
    const vectors = await this.embeddings.embedDocuments(documents.map(document => document.pageContent))
    return this.addVectors(vectors, documents, options)
  }

  /**
   * Writes documents with the vectors that you computed. The first write
   * creates the index with the length of the first vector as its dimension.
   *
   * @param vectors - One vector for each document.
   * @param documents - Up to 10,000 documents.
   * @param options - The ids of documents that carry no `id`.
   * @returns The id of each document, generated where neither gives one.
   * @throws A `NarsilError` with `VECTOR_DIMENSION_MISMATCH` for a vector whose
   * length differs from the index's dimension, before anything is written. An
   * empty index whose declared metadata keys, or whose metric where this store
   * sets one, differ from this store's raises `CONFIG_INVALID`, which asks for
   * the index to be dropped first.
   */
  async addVectors(
    vectors: number[][],
    documents: DocumentInterface[],
    options?: NarsilAddDocumentOptions,
  ): Promise<string[]> {
    if (!Array.isArray(vectors) || !Array.isArray(documents) || vectors.length !== documents.length) {
      throw new NarsilError(ErrorCodes.DOC_VALIDATION_FAILED, 'Pass one vector for each document')
    }
    if (documents.length === 0) return []
    requireRecordCount(documents.length, 'documents')
    const ids = requireIds(idsOfDocuments(documents, options?.ids), documents.length)
    return this.#writes.enqueue(this.indexName, async () => {
      const existing = await this.#existingLayout()
      let createdHere = false
      if (existing === undefined) {
        const dimension = dimensionOfFirst(vectors)
        documentRecords(plannedLayout(this.indexName, dimension, this.metric), vectors, documents, ids)
        createdHere = await this.#createIndex(dimension)
      }
      const layout = existing ?? (await this.#layouts.fresh(this.indexName))
      if (!createdHere) await requireMatchingEmptyIndex(this.#target, layout, vectors, this.#settings)
      const records = documentRecords(layout, vectors, documents, ids)
      await applyWrite(this.#target, layout, { records }, this.#maxRequestBytes)
      return ids
    })
  }

  /**
   * Removes documents by id, or every document that a filter matches.
   * Removing an id that the index lacks does nothing.
   *
   * @param params - Either `ids` or `filter`.
   */
  async delete(params?: NarsilDeleteParams): Promise<void> {
    const ids = params?.ids
    const filter = params?.filter
    if ((ids === undefined) === (filter === undefined)) {
      throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Pass either ids or filter to delete')
    }
    if (ids !== undefined) {
      if (!Array.isArray(ids)) throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'ids has to be a list of ids')
      const unique = [...new Set(ids)]
      requireIds(unique, unique.length)
      await this.#writes.enqueue(this.indexName, () =>
        removeIds(this.#target, this.indexName, unique, this.#maxRequestBytes),
      )
      return
    }
    const selection = requireSelectiveFilter(storedFilterOf(filter), 'deletes documents')
    await this.#writes.enqueue(this.indexName, () =>
      removeMatching(this.#target, this.indexName, selection, this.#maxRequestBytes),
    )
  }

  /**
   * Finds the documents nearest to a query vector, best match first.
   *
   * @param query - The query vector.
   * @param k - How many documents to return.
   * @param filter - A filter on metadata keys.
   * @returns Each document with its score.
   */
  async similaritySearchVectorWithScore(
    query: number[],
    k: number,
    filter?: NarsilMetadataFilter,
  ): Promise<[Document, number][]> {
    const hits = await this.#nearest(query, requireLimit(k, 'k'), filter, false)
    return hits.map(hit => [this.#document(hit), hit.score])
  }

  /**
   * Picks documents that match the query while differing from each other, by
   * maximal marginal relevance over the `fetchK` nearest documents.
   *
   * @param query - The query text.
   * @param options - `k`, `fetchK` (20 by default), `lambda` (0.5 by default), and a filter.
   * @returns The chosen documents.
   */
  async maxMarginalRelevanceSearch(
    query: string,
    options: MaxMarginalRelevanceSearchOptions<this['FilterType']>,
  ): Promise<Document[]> {
    const k = requireLimit(options.k, 'k')
    const fetchK = requireLimit(options.fetchK ?? DEFAULT_MMR_FETCH_K, 'fetchK')
    const lambda = options.lambda ?? DEFAULT_MMR_LAMBDA
    if (typeof lambda !== 'number' || !(lambda >= 0 && lambda <= 1)) {
      throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'lambda has to be a number from 0 to 1')
    }
    const embedding = await this.embeddings.embedQuery(query)
    const hits = await this.#nearest(embedding, fetchK, options.filter, true)
    if (hits.length === 0) return []
    const chosen = maximalMarginalRelevance(
      embedding,
      hits.map(hit => hit.vector ?? []),
      lambda,
      k,
    )
    return chosen.flatMap(position => {
      const hit = hits[position]
      return hit === undefined ? [] : [this.#document(hit)]
    })
  }

  /**
   * Builds a store and writes one document for each text.
   *
   * @param texts - The texts to embed.
   * @param metadatas - One metadata object for each text, or one object for all of them.
   * @param embeddings - The model that embeds documents and queries.
   * @param args - The store's settings.
   * @returns The store, holding the new documents.
   */
  static async fromTexts(
    texts: string[],
    metadatas: object[] | object,
    embeddings: EmbeddingsInterface,
    args: NarsilVectorStoreArgs,
  ): Promise<NarsilVectorStore> {
    const documents = texts.map(
      (pageContent, at) =>
        new Document({ pageContent, metadata: Array.isArray(metadatas) ? (metadatas[at] ?? {}) : metadatas }),
    )
    return NarsilVectorStore.fromDocuments(documents, embeddings, args)
  }

  /**
   * Builds a store and writes the documents.
   *
   * @param documents - The documents to embed and write.
   * @param embeddings - The model that embeds documents and queries.
   * @param args - The store's settings.
   * @returns The store, holding the documents.
   */
  static async fromDocuments(
    documents: DocumentInterface[],
    embeddings: EmbeddingsInterface,
    args: NarsilVectorStoreArgs,
  ): Promise<NarsilVectorStore> {
    const store = new NarsilVectorStore(embeddings, args)
    await store.addDocuments(documents)
    return store
  }

  /**
   * Builds a store over an index that exists already.
   *
   * @param embeddings - The model that embeds queries and new documents.
   * @param args - The store's settings.
   * @returns The store.
   * @throws A `NarsilError` with `INDEX_NOT_FOUND` when the index doesn't
   * exist, and `CONFIG_INVALID` when a vector store didn't create it.
   */
  static async fromExistingIndex(
    embeddings: EmbeddingsInterface,
    args: NarsilVectorStoreArgs,
  ): Promise<NarsilVectorStore> {
    const store = new NarsilVectorStore(embeddings, args)
    await store.#layouts.fresh(store.indexName)
    return store
  }

  async #existingLayout(): Promise<IndexLayout | undefined> {
    try {
      return await this.#layouts.fresh(this.indexName)
    } catch (error) {
      if (isNarsilError(error) && error.code === ErrorCodes.INDEX_NOT_FOUND) return undefined
      throw error
    }
  }

  async #createIndex(dimension: number): Promise<boolean> {
    try {
      await this.#target.createIndex(
        this.indexName,
        vectorIndexDefinition(dimension, this.metric, this.#metadataSchema),
      )
      return true
    } catch (error) {
      if (!isNarsilError(error) || error.code !== ErrorCodes.INDEX_ALREADY_EXISTS) throw error
      return false
    }
  }

  async #nearest(
    vector: unknown,
    limit: number,
    filter: NarsilMetadataFilter | undefined,
    includeVector: boolean,
  ): Promise<NearestHit[]> {
    const filters = storedFilterOf(filter)
    return this.#layouts.withLayout(this.indexName, layout =>
      searchNearest(this.#target, layout, {
        vector,
        limit,
        ...(filters === undefined ? {} : { filters }),
        includeVector,
        fields: [CONTENT_FIELD, METADATA_FIELD],
      }),
    )
  }

  #document(hit: NearestHit): Document {
    const content = hit.fields[CONTENT_FIELD]
    return new Document({
      id: hit.id,
      pageContent: typeof content === 'string' ? content : '',
      metadata: storedMetadata(hit.fields[METADATA_FIELD]),
    })
  }
}
