import type { EmbeddingAdapter } from './adapters'
import type { BM25Params } from './bm25'
import type { SynonymRule } from './synonyms'

export type { BM25FieldParams, BM25Params } from './bm25'

/**
 * A document as the engine stores it: any set of fields, with an optional `id`.
 *
 * The engine takes the `id` field as the document id when you insert without
 * passing one. Every other field must match the type its schema declares.
 *
 * @public
 */
export type AnyDocument = Record<string, unknown> & {
  /** Identifier the engine stores this document under when you insert without passing one separately. */
  id?: string
}

/**
 * Each of these options can follow the base type of a `string` or `string[]`
 * field after a colon, as in `string:sortable:pattern`.
 *
 * The engine can sort by a field whose type includes `sortable`. On a single
 * `string` field with that option, the engine can also test a text range with
 * `gt`, `gte`, `lt`, `lte`, or `between`. The engine keeps a pattern index for
 * a field whose type includes `pattern`. It answers `contains`, `eq`, `ne`,
 * `in`, `nin`, `startsWith`, and `endsWith` on that field from the index,
 * comparing case folds for any of those tests that sets `caseFold`. The engine
 * raises `DOC_VALIDATION_FAILED` for a value longer than
 * {@link IndexConfig.patternValueLimit} in such a field. For a query with
 * {@link QueryParams.partialWords} set, the engine also matches each query
 * word inside the longer words of a field whose type includes `partial`. It
 * raises `CONFIG_INVALID` for such a field in an index whose `surfaceForms`
 * setting is false, because it matches inside the original spellings of
 * words, which it records only while that setting is on.
 *
 * @public
 */
export type TextFieldOption = 'sortable' | 'pattern' | 'partial'

/**
 * This union contains every string of options that can follow a base type,
 * with each option after a colon. The options can come in any order, although
 * each one can appear only once.
 *
 * @public
 */
export type FieldOptionChain<Remaining extends string> = {
  [Option in Remaining]: `:${Option}` | `:${Option}${FieldOptionChain<Exclude<Remaining, Option>>}`
}[Remaining]

/**
 * The engine indexes each field of a schema according to the field's type,
 * which is one of these.
 *
 * The engine splits a `string` value into words, so it can find the document
 * by any word in the value. It can filter and sort by a `number`, `boolean`,
 * or `enum` field. A `geopoint` value is a latitude and longitude pair. A
 * `vector[N]` value is an embedding with N dimensions. For each list form, the
 * engine indexes every element of the list.
 *
 * The engine stores and compares a `verbatim` value exactly as written, as one
 * piece of text. Because the engine keeps that value whole, it leaves the
 * field out of keyword search, although it can test the whole value in a
 * filter. The engine keeps a pattern index for every `verbatim` field, so it
 * can also test such a field with `contains` and `caseFold`.
 *
 * Add the {@link TextFieldOption} options to a `string` or `string[]` type, or
 * `sortable` alone to a `verbatim` or `verbatim[]` type, as in
 * `string:sortable:pattern` or `verbatim[]:sortable`. The engine stores the
 * options in the order `sortable`, `pattern`, `partial`, whatever their order
 * in the type name. It raises `SCHEMA_INVALID_TYPE` for any other
 * option, such as `number:sortable` or `verbatim:pattern`, and for an option
 * written twice.
 *
 * To sort by a text field, the engine keeps up to the first 512 code points of
 * every document's value in memory, against 8 bytes per document for a number
 * field. For that reason, the engine sorts by a text field only where the
 * field's type includes `sortable`, while it raises `SEARCH_INVALID_FIELD`
 * for a sort on any other text field.
 *
 * @public
 */
export type FieldType =
  | 'string'
  | `string${FieldOptionChain<TextFieldOption>}`
  | 'string[]'
  | `string[]${FieldOptionChain<TextFieldOption>}`
  | 'verbatim'
  | 'verbatim:sortable'
  | 'verbatim[]'
  | 'verbatim[]:sortable'
  | 'number'
  | 'boolean'
  | 'enum'
  | 'geopoint'
  | `vector[${number}]`
  | 'number[]'
  | 'boolean[]'
  | 'enum[]'

/**
 * The field layout of an index, written as a plain object.
 *
 * Each key names a field and each value is either its {@link FieldType} or a
 * nested schema, which is how you describe an object inside a document.
 * Nesting goes four levels deep.
 *
 * @public
 */
export type SchemaDefinition = {
  [field: string]: FieldType | SchemaDefinition
}

/**
 * How the engine codes vectors once a field is promoted to an HNSW graph.
 *
 * Every `osq` mode applies optimised scalar quantization, which centres each
 * vector on the field's centroid and then fits an interval to that vector
 * alone. The digit in the mode name gives the bits that each dimension's code
 * holds, so `osq8` stores a byte per dimension, while `osq4`, `osq2`, and
 * `osq1` store four, two, and one bit. A search ranks its candidates by their
 * codes before it re-scores the nearest of them against the full-precision
 * vectors. `none` stores no code, so the engine ranks by the vectors alone.
 *
 * When the configuration leaves this unset, the engine takes `osq4` at 384
 * dimensions and above and `osq8` below 384.
 *
 * @public
 */
export type VectorQuantizationMode = 'osq8' | 'osq4' | 'osq2' | 'osq1' | 'none'

/**
 * Where a vector field keeps its full-precision vectors.
 *
 * A `memory` field holds them in memory. A `disk` field keeps its codes and
 * its graph in memory, while it reads a full-precision vector from the
 * field's checkpoint file whenever a search re-scores that candidate or a
 * document read returns it. A `disk` field therefore needs filesystem
 * durability. Asking for one on an engine without it fails with
 * `CONFIG_INVALID`. When the configuration leaves this unset, an engine with
 * filesystem durability takes `disk` and every other engine takes `memory`.
 *
 * @public
 */
export type VectorStorageMode = 'memory' | 'disk'

/**
 * Controls when a vector field moves from a brute-force scan to an HNSW graph,
 * and how that graph is built.
 *
 * A small field answers faster from a brute-force scan, so the engine builds a
 * graph only once the field holds enough vectors to earn one. Leave every
 * field unset to accept the engine defaults.
 *
 * @public
 */
export interface VectorIndexConfig {
  /** The engine promotes the field to an HNSW graph once it holds this many vectors. */
  threshold?: number
  /**
   * A selectivity ratio between 0 and 1, defaulting to 0.03. A filtered search
   * whose filter matches a smaller share of the graph's vectors scans just the
   * matches, and one matching a larger share searches the graph. The engine
   * clamps any value outside that range to it.
   */
  filterThreshold?: number
  /** These settings shape the graph: neighbours per node, build-time exploration, and the metric that ranks results. */
  hnswConfig?: {
    /** The graph keeps this many neighbours per node. */
    m?: number
    /** The engine explores this many candidates as it builds the graph. */
    efConstruction?: number
    /** This metric ranks the results. */
    metric?: 'cosine' | 'dotProduct' | 'euclidean'
  }
  /** The engine codes the promoted vectors in this mode. When this is unset, it picks the mode by the field's dimension. Set `none` to rank by the vectors alone. */
  quantization?: VectorQuantizationMode
  /** The engine keeps the field's full-precision vectors here. When this is unset, it picks `disk` under filesystem durability and `memory` on every other engine. */
  storage?: VectorStorageMode
}

/**
 * Connects an index to an embedding adapter and says which fields feed it.
 *
 * On each write, the engine embeds the source text for each missing vector.
 *
 * @public
 */
export interface EmbeddingFieldConfig {
  /** Use a registered name to reconnect the adapter after a restart. */
  adapter?: EmbeddingAdapter | string
  /** The index keeps this many values per vector. For shorter vectors, the engine scales the prefix to unit length. The default is the adapter's full length. */
  dimensions?: number
  /** This maps each vector field to the text field, or fields, the engine embeds into it. */
  fields: Record<string, string | string[]>
}

/**
 * Replaces a language's stop word list, either with a fixed set or with a
 * function that receives the language defaults and returns the set to use.
 *
 * @public
 */
export type StopWordOverride = Set<string> | ((defaults: Set<string>) => Set<string>)

/**
 * Everything {@link Narsil.createIndex} needs to build an index.
 *
 * Only `schema` is required. The rest tune analysis, scoring, partitioning,
 * and vector handling, and each one falls back to an engine default.
 *
 * @public
 */
export interface IndexConfig {
  /** This layout fixes the type of every field you search, filter, or sort on. */
  schema: SchemaDefinition
  /** The engine tokenises and stems text fields with the language module registered under this name. It uses English by default. */
  language?: string
  /** These settings control how the index splits documents across partitions as it grows. */
  partitions?: PartitionConfig
  /** A query scores this way unless it asks for another mode. */
  defaultScoring?: ScoringMode
  /**
   * These parameters tune BM25 for this index and for each of its text fields.
   * A search can override them with {@link QueryParams.bm25}, and
   * {@link BM25Operations.updateBM25} replaces them on a live index.
   */
  bm25?: BM25Params
  /** This replaces the language's stop words, either inline or by the name a stop word list registered under. */
  stopWords?: StopWordOverride | string
  /** This replaces the language's tokeniser, either inline or by the name a tokeniser registered under. */
  tokenizer?: CustomTokenizer | string
  /**
   * Setting this records term positions in each posting, which phrase search
   * compares. An index that opts out stores less, and the engine refuses a
   * phrase on it with `SEARCH_INVALID_PHRASE`. Highlighting works either way,
   * because the engine's highlighter analyses the stored text again.
   */
  trackPositions?: boolean
  /**
   * Setting this to `'disk'` lets the index answer from segment files that the
   * engine reads by position, so its keyword index and documents can outgrow
   * the node's memory once a checkpoint covers them. The default is `'memory'`,
   * and `'disk'` raises `CONFIG_INVALID` without filesystem durability.
   */
  textStorage?: 'memory' | 'disk'
  /** These settings control when vector fields move to an HNSW graph, and how that graph is built. */
  vectorPromotion?: VectorIndexConfig
  /**
   * Setting this makes the engine reject a document with a field that the
   * schema does not declare, and throw `SEARCH_INVALID_FIELD` for a filter,
   * sort, facet, or group on such a field. The engine accepts extra fields by
   * default.
   */
  strict?: boolean
  /**
   * Setting this returns the vector fields on every search, listing, and get
   * of this index. A read leaves them out by default, and a read that sets
   * `document: { vectors: false }` leaves them out even here.
   */
  returnVectors?: boolean
  /** These settings embed text fields into vector fields on every write. */
  embedding?: EmbeddingFieldConfig
  /** The engine rejects an insert or an update of a document that lacks any of these fields, with `DOC_MISSING_REQUIRED_FIELD`. */
  required?: string[]
  /**
   * Setting this to false stops the index recording the spellings a stemmer
   * changed, so {@link Narsil.suggest} and prefix completions fall back to
   * index stems such as `qualiti`. It defaults to true, which costs a little
   * insert throughput and one entry per changed spelling.
   */
  surfaceForms?: boolean
  /**
   * Setting this to true lets a query typed without marks find the words that
   * carry them, so `oko` finds `ọkọ` and `cafe` finds `café`, while a word
   * typed as written still ranks first. False turns that off. Leave it unset
   * to take the language's default, which is on for most languages written
   * in the Latin script and off for English. The index stores nothing extra,
   * so {@link AnalysisOperations.changeAnalysis} switches it without a rebuild.
   */
  foldMarks?: boolean
  /**
   * The engine raises `DOC_VALIDATION_FAILED` for a document whose value in a
   * `verbatim` field, or in a field whose type includes `pattern`, is longer
   * than this many code points. It tests each element of a list separately.
   * Set a whole number from 1 to 65,536, or leave this unset for a limit of
   * 8,192. For any other value, {@link Narsil.createIndex} throws
   * `CONFIG_INVALID`.
   */
  patternValueLimit?: number
  /**
   * A search for any word in a rule of this set also matches the synonyms
   * that the rule gives that word, and a document that holds a synonym scores
   * as though it held the word itself. The engine analyses each word with the
   * index's language, tokeniser, and stop words, so a word must analyse to
   * exactly one token. {@link Narsil.createIndex} throws `CONFIG_INVALID` for
   * a stop word, a phrase, a word that holds a control character, or a set
   * beyond 100,000 rules, 500,000 words, or 4,194,304 bytes of words in UTF-8.
   * {@link SynonymOperations.updateSynonyms} replaces the set without a rebuild.
   */
  synonyms?: SynonymRule[]
}

/**
 * A tokeniser that you supply, which replaces the tokeniser of the language module.
 *
 * The engine calls it for every text field on write and for every query term,
 * so the same rules apply on both sides.
 *
 * @public
 */
export interface CustomTokenizer {
  /**
   * Splits one field value into the tokens the engine indexes.
   *
   * @param text - The raw field value, before any stemming or stop word removal.
   * @returns Each token with its ordinal position in the field, which the
   * engine writes into postings when `trackPositions` is on, and which a
   * prefix query reads to find the last typed word. Each token must be a
   * string and each position a whole number from 0 to 4,294,967,295. The
   * engine refuses any other result, with `DOC_VALIDATION_FAILED` for a
   * document, which it then stores nothing from, and with `CONFIG_INVALID`
   * for a query.
   */
  tokenize(text: string): Array<{ token: string; position: number }>
}

/**
 * How many partitions an index opens with, and how many documents it accepts.
 *
 * An index opens with `maxPartitions` partitions and keeps that count until
 * {@link Narsil.rebalance} changes it, because the engine adds no partition unless
 * you ask for one. Set `watermark` to learn through the `partitionWatermark` event
 * when an index fills its capacity.
 *
 * @public
 */
export interface PartitionConfig {
  /**
   * The index accepts this many documents for each of its partitions, so its
   * capacity is this number multiplied by its partition count. A write beyond
   * that capacity raises `PARTITION_CAPACITY_EXCEEDED`. Leave the field unset
   * to accept any number.
   */
  maxDocsPerPartition?: number
  /** The index opens with this many partitions, 1 by default, and no rebalance may take it higher. */
  maxPartitions?: number
  /** The engine emits `partitionWatermark` once the index fills this share of its capacity, above 0 and at most 1. */
  watermark?: number
}

/**
 * How a query gathers the term statistics BM25 scores with.
 *
 * `local` scores each partition from the statistics of that partition, which is fastest and
 * accurate enough for evenly spread data. `dfs` gathers document frequencies
 * across partitions first, so every score compares like for like. `broadcast`
 * sends the query to every partition and merges the results.
 *
 * @public
 */
export type ScoringMode = 'local' | 'dfs' | 'broadcast'

/**
 * Per-write options every write accepts.
 *
 * A write returns once the main copy holds it, and it reaches the worker
 * copies afterwards, so a query that a copy answers may come back without a
 * write that returned before it.
 *
 * @public
 */
export interface WriteOptions {
  /**
   * Setting this makes the write return only once every worker copy holding
   * the index has applied it, so the next query sees it whichever copy
   * answers. Leave it off for a load, and call
   * {@link DocumentWriteOperations.waitForWrites} once at the end.
   */
  wait?: boolean
}

/**
 * Per-write options for {@link DocumentWriteOperations.insert} and
 * {@link DocumentWriteOperations.insertBatch}.
 *
 * @public
 */
export interface InsertOptions extends WriteOptions {
  /**
   * Setting this stores the document object you passed instead of a copy,
   * which saves a clone on a large load. Changing that object afterwards
   * changes the stored document with it, so pass this only for a document you
   * discard.
   */
  skipClone?: boolean
}
