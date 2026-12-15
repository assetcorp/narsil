import type { MemoryStats } from '../../types/memory'
import type { AnyDocument, BM25Params, InsertOptions, WriteOptions } from '../../types/schema'
import type { DocumentProjection } from '../../types/search'
import type { SynonymRule } from '../../types/synonyms'

/** Declarative index configuration accepted over HTTP. Function-valued engine
 * options (custom tokenizer, stopWords-as-function, group reducer, embedding
 * adapter object) are not representable here; the embedding adapter is named
 * instead via {@link CreateIndexEmbedding}.
 *
 * @public */
export interface CreateIndexRequest {
  /** The server creates the index under this name. */
  name: string
  /** This carries the schema and settings, in the subset JSON can express. */
  config: HttpIndexConfig
}

/**
 * How a JSON `createIndex` request connects an index to an embedding adapter.
 *
 * An adapter is a function and cannot cross JSON, so the request names one the
 * server registered instead of carrying it.
 *
 * @public
 */
export interface CreateIndexEmbedding {
  /** This names an adapter the server registered under `embeddingAdapters`. */
  adapter?: string
  /** The server keeps this many values per vector and scales shorter vectors to unit length. The default is the adapter's full length. */
  dimensions?: number
  /** This maps each vector field to the text field, or fields, the server embeds into it. */
  fields: Record<string, string | string[]>
}

/**
 * The body of `POST /indexes/{name}/documents`.
 *
 * @public
 */
export interface InsertBody {
  /** The server stores this document. */
  document: AnyDocument
  /** The server stores the document under this id, and takes the document's `id` field or a new id where you leave this out. */
  id?: string
  /** These settings control how the write reaches the worker copies. */
  options?: InsertOptions
}

/**
 * The body of `PUT` and of `PATCH /indexes/{name}/documents/{id}`.
 *
 * @public
 */
export interface DocumentBody {
  /** The server writes this document under the id in the path. */
  document: AnyDocument
  /** These settings control how the write reaches the worker copies. */
  options?: WriteOptions
}

/**
 * The body of `POST /indexes/{name}/documents/_multi-get`.
 *
 * @public
 */
export interface MultiGetBody {
  /** The server fetches the documents with these ids. */
  docIds: string[]
  /** This chooses how much of each document comes back. Every field apart from the vector fields comes back by default. */
  document?: DocumentProjection
}

/**
 * The body of `POST /indexes/{name}/documents/_batch`.
 *
 * @public
 */
export interface BatchBody {
  /** The server performs this action, and `insert` where you leave it out. */
  action?: 'insert' | 'update' | 'delete'
  /** The `insert` action writes these documents. */
  documents?: AnyDocument[]
  /** The `update` action replaces the document under each of these ids. */
  updates?: Array<{
    /** The update replaces the document with this id. */
    docId: string
    /** The update writes this document. */
    document: AnyDocument
  }>
  /** The `delete` action removes the documents with these ids. */
  docIds?: string[]
  /** These settings apply to the whole batch. */
  options?: InsertOptions
}

/**
 * The body of `POST /indexes/{name}/_change-analysis`, where a key that you
 * leave out keeps its current value.
 *
 * @public
 */
export interface ChangeAnalysisBody {
  /** This is the name of a language registered on the server. */
  language?: string
  /** This is a name registered on the server, or `null` for the language default. */
  tokenizer?: string | null
  /** This is a name registered on the server, a list of words, or `null` for the language default. */
  stopWords?: string | string[] | null
  /** This turns folded matching on or off, or `null` returns it to the language default, and a change to it alone needs no rebuild. */
  foldMarks?: boolean | null
}

/**
 * The body of `POST /indexes/{name}/_rebalance`.
 *
 * @public
 */
export interface RebalanceBody {
  /** The index moves to this many partitions, which must be a positive whole number. */
  targetPartitionCount?: number
}

/**
 * The index settings a JSON request can carry, which is {@link IndexConfig}
 * minus everything that is a function.
 *
 * A custom tokeniser, a stop-word function, and an embedding adapter object
 * have no JSON form, so an HTTP client names a registered one or supplies a
 * plain list instead.
 *
 * @public
 */
export interface HttpIndexConfig {
  /** This layout gives each value as either a field type or a nested schema. */
  schema: Record<string, unknown>
  /** The server tokenises and stems text fields with the language module registered under this name. */
  language?: string
  /** These settings control how the index splits documents across partitions as it grows. */
  partitions?: { maxDocsPerPartition?: number; maxPartitions?: number; watermark?: number }
  /** A query scores this way unless it asks for another mode. */
  defaultScoring?: 'local' | 'dfs' | 'broadcast'
  /** These parameters tune BM25 for this index and for each of its text fields. */
  bm25?: BM25Params
  /** This is the name of a tokeniser registered on the server, which then splits text in place of the tokeniser of the language. */
  tokenizer?: string
  /** This name of a stop word set registered on the server, or this list, replaces the language's stop words. */
  stopWords?: string | string[]
  /** Setting this to true lets a query typed without marks match the words of a document that carry marks, and false turns that off. Where it is unset, the language decides. */
  foldMarks?: boolean
  /** Setting this records term positions in each posting, which the `.nrsl` format carries for readers that match phrases. Highlighting works without it. */
  trackPositions?: boolean
  /** Setting this to `disk` lets the index answer from segment files that the server reads by position, which needs filesystem durability. The default is `memory`. */
  textStorage?: 'memory' | 'disk'
  /** Setting this to false returns index stems from suggestions and prefix expansion, instead of the words users typed. */
  surfaceForms?: boolean
  /** These settings control when vector fields move to an HNSW graph, and how that graph is built. */
  vectorPromotion?: Record<string, unknown>
  /** Setting this rejects a document carrying a field the schema does not declare. */
  strict?: boolean
  /** Setting this returns the vector fields on every search, listing, and read of this index, which otherwise leave them out unless the request asks for them. */
  returnVectors?: boolean
  /** This names a server-registered embedding adapter and the fields it embeds. */
  embedding?: CreateIndexEmbedding
  /** The server rejects a document that omits any of these fields. */
  required?: string[]
  /** The server returns a `DOC_VALIDATION_FAILED` error for a document whose value in a `verbatim` field, or in a field whose type includes `pattern`, is longer than this many code points. Set a whole number from 1 to 65,536, or leave this unset for a limit of 8,192. */
  patternValueLimit?: number
  /** A search for a word in one of these rules also matches its synonyms, and the server refuses a set beyond 100,000 rules, 500,000 words, or 4,194,304 bytes of words in UTF-8 with `CONFIG_INVALID`. */
  synonyms?: SynonymRule[]
}

/**
 * One record an import refused, naming the line it came from and why the
 * server rejected it.
 *
 * @public
 */
export interface ImportError {
  /** The failing record sat on this line of the body, counting from one. */
  line?: number
  /** The engine rejected the document stored under this id. */
  docId?: string
  /** This says which failure it is. */
  code: string
  /** This describes the failure, for a log or a person. */
  message: string
  /** The server puts the facts that explain the failure here where it has any, such as the `reason` for a line that it refused to parse because parsing the line could fill the heap. */
  details?: Record<string, unknown>
}

/**
 * What one import produced.
 *
 * `errors` is capped by the server's `maxImportErrors` limit while `failed`
 * counts every refusal, so a run that trips the cap reports the true total and
 * sets `errorsTruncated`.
 *
 * @public
 */
export interface ImportResult {
  /** The engine accepted this many documents. */
  indexed: number
  /** The server refused this many records in total. */
  failed: number
  /** The first refusals, up to the server's reporting cap. */
  errors: ImportError[]
  /** Setting this says more records failed than `errors` lists. */
  errorsTruncated: boolean
}

/**
 * What a server announces at `/capabilities`, which is how a client finds out
 * whether an optional route or mode is available before it sends a request.
 *
 * A server that answers 404 here predates the endpoint, so treat every optional
 * capability as absent.
 *
 * @public
 */
export interface CapabilitiesResponse {
  /** Each name marks one capability this server serves. */
  capabilities: string[]
}

/**
 * The body `GET /stats/memory` answers with, which is the engine's {@link MemoryStats}
 * plus the number of worker threads the server receives requests on. Only the
 * server can report that count, because it starts those threads.
 *
 * @public
 */
export interface MemoryStatsResponse extends MemoryStats {
  /**
   * This many worker threads receive requests and answer searches from the
   * copies they hold. The count is zero where the main thread answers everything
   * itself, which happens under `workers.enabled: false`, on a runtime without
   * worker threads, and on a cluster node's engine. See
   * {@link NarsilServer.requestThreadCount}.
   */
  requestThreads: number
}
