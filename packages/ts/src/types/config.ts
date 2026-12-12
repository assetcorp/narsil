import type { EmbeddingAdapter, InvalidationAdapter, PersistenceAdapter, RerankAdapter } from './adapters'
import type { NarsilEventHandlers } from './events'
import type { NarsilPlugin } from './plugins'
import type { BM25Params, CustomTokenizer } from './schema'

export type { BM25Params, CustomTokenizer }

/**
 * Everything {@link createNarsil} accepts when it builds an engine.
 *
 * Every field is optional, and an engine created without any of them keeps
 * its indexes in memory alone. Add persistence to survive a restart, add
 * invalidation to share a store with another process, and add durability to
 * recover the writes made since the last snapshot.
 *
 * @public
 */
export interface NarsilConfig {
  /** This adapter writes partitions somewhere they outlive the process. */
  persistence?: PersistenceAdapter
  /** This channel carries partition changes to other instances sharing the store. */
  invalidation?: InvalidationAdapter
  /** These hooks observe or reject writes, searches, and lifecycle changes. */
  plugins?: NarsilPlugin[]
  /** This supplies the id for a document inserted without one. The engine generates a UUID v7 by default. */
  idGenerator?: () => string
  /** These settings control when an index gains worker copies, how many threads they share, and when an idle index gives them up. */
  workers?: WorkerConfig
  /** Every index uses this adapter unless the config of the index names another. */
  embedding?: EmbeddingAdapter
  /** Named adapters; names persist in index metadata so recovery can rebind. */
  embeddingAdapters?: Record<string, EmbeddingAdapter>
  /** Assign a common space to vector fields whose embeddings are comparable across indexes. The outer key selects an index and the inner key selects a field. */
  vectorSpaces?: Record<string, Record<string, string>>
  /**
   * These rerank adapters are registered under their keys, so that a query
   * can give a key in `rerank.adapter`. The engine throws
   * `RERANK_CONFIG_INVALID` for an empty key and for an entry without a
   * `rerank` function.
   */
  rerankAdapters?: Record<string, RerankAdapter>
  /**
   * The engine waits this many milliseconds for a rerank adapter to score one
   * query, and 30,000 by default. It then cancels the call through the
   * adapter's abort signal and throws `RERANK_FAILED`. Set a whole number of
   * at least 1; {@link createNarsil} throws `CONFIG_INVALID` for any other
   * value.
   */
  rerankTimeout?: number
  /**
   * A query may rerank at most this many of its top hits, which caps the
   * documents that one query sends to a model. Set a whole number from 1 to
   * 1,000, or leave it out for 100; {@link createNarsil} throws
   * `CONFIG_INVALID` for any other value.
   */
  maxRerankWindow?: number
  /** These settings recover the writes made since the last snapshot. */
  durability?: DurabilityConfig
  /** These settings control what the engine does when an index's stored analysis differs from its language module. */
  analysis?: AnalysisConfig
  /** These limits close indexes while keeping their durable files ready to reopen. */
  lifecycle?: IndexLifecycleConfig
  /**
   * These listeners receive events from the moment that the engine starts.
   * The engine registers each one before it recovers any index, so a listener
   * here receives the `layoutUpgrade` events of that recovery, which come
   * before {@link createNarsil} returns the engine. For a name outside
   * {@link NarsilEventMap}, or an entry that is not a function,
   * {@link createNarsil} throws `CONFIG_INVALID`.
   */
  events?: NarsilEventHandlers
  /**
   * This is the most work that the engine may do on the pattern tests and
   * phrases of one search, counted over every partition that it searches. For
   * a phrase, the engine adds one unit for each posting of its starting word
   * that it visits, and one for each position that it compares. For a pattern
   * test, it adds one unit for each run of three code points that it looks up in a pattern
   * index, one for each entry that it reads from a pattern index, and one for
   * each step of its matcher. For a text whose case fold is shorter than three
   * code points, it counts each document that it checks as an entry that it
   * reads. It counts an `in` or `nin` test as one `eq` test for each distinct
   * value in its list. For an `eq` test with a `tolerance`, it also adds one
   * unit for each cell that it fills in the table of edit distances between
   * the text and a value. It also counts the preparation of that test once for
   * a search, however many worker copies prepare it. Once the count passes the
   * cap, the engine throws `SEARCH_WORK_CAP_EXCEEDED`. The cap
   * defaults to 25,000,000 units. For any value other than a whole number from
   * 1 to `Number.MAX_SAFE_INTEGER`, {@link createNarsil} throws
   * `CONFIG_INVALID`.
   */
  patternWorkCap?: number
  /**
   * These fractions set the memory levels at which the engine stops and resumes
   * accepting inserts and updates, so that a write cannot take the process past
   * its memory limit. Inside a cluster node, the memory settings of the node
   * apply in place of these. For a fraction outside the range that
   * {@link MemoryConfig} describes, {@link createNarsil} throws `CONFIG_INVALID`
   * on Node.js and on a phone. A browser reports no memory limit, so the
   * engine there ignores this setting and leaves it unchecked.
   */
  memory?: MemoryConfig
  /**
   * The secret key that popular query suggestions scramble each person's ID
   * with. Give every node of a cluster the same key. Without it, the engine
   * counts no search and builds no suggestion. Import
   * `@delali/narsil/query-suggestions` to reach the feature.
   */
  querySuggestions?: QuerySuggestionsConfig
}

/**
 * The engine settings of popular query suggestions.
 *
 * @public
 */
export interface QuerySuggestionsConfig {
  /**
   * A secret of at least 32 bytes, as bytes or as text whose UTF-8 bytes the
   * engine takes. No snapshot, backup, or payload holds it.
   */
  key: string | Uint8Array
}

/**
 * The memory levels at which an engine stops and resumes accepting inserts and
 * updates.
 *
 * The engine measures its process memory and its heap before a write whenever
 * its latest measurement is more than 10 milliseconds old. It counts as full once
 * either figure passes `blockWritesAbove` of its limit, and as clear again once
 * both fall below `resumeWritesBelow`, so that an engine near the threshold
 * does not switch writes on and off. While the engine is full, it refuses every
 * insert and update with `MEMORY_WRITE_BLOCKED` and the reason `memory_full`,
 * and it accepts removes, searches, and document reads, so that you can free
 * memory by removing documents. It also refuses a document whose indexing could
 * take the memory in use past the block level, with the reason
 * `write_would_fill_memory`. In a batch, it refuses that document and every
 * later one, and it keeps the documents that it has already indexed. A runtime
 * that reports no memory limit, such as a browser, leaves every write
 * unchecked.
 *
 * @public
 */
export interface MemoryConfig {
  /**
   * The engine counts as full once either memory figure passes this fraction
   * of its limit. It must lie above `resumeWritesBelow` and at most 1, and it
   * is 0.9 where you set none. On Node.js, the engine compares its heap with
   * the smaller of this setting and 0.75, because V8 stops a process after four
   * full collections in a row that each leave the old generation holding at
   * least 0.8 of its limit.
   */
  blockWritesAbove?: number
  /**
   * A full engine accepts writes again once both memory figures fall below
   * this fraction of their limits. It must lie above 0 and below
   * `blockWritesAbove`, and it is 0.8 where you set none. On Node.js, the
   * engine compares its heap with the smaller of this setting and 0.65, for the
   * same reason that it caps the heap side of `blockWritesAbove` at 0.75.
   */
  resumeWritesBelow?: number
}

/**
 * Limits on the indexes one engine keeps open in memory.
 *
 * @public
 */
export interface IndexLifecycleConfig {
  /** An index closes after this many milliseconds without activity. */
  idleTimeoutMs?: number
  /** The engine keeps at most this many indexes open at once. */
  maxOpenIndexes?: number
  /** Open indexes may use at most this many estimated bytes in total. */
  maxOpenBytes?: number
  /** At most this many callers may wait behind one index reopen. */
  maxReopenWaiters?: number
}

/**
 * Describes an index whose stored terms came from an older analysis than the
 * one its language module carries today.
 *
 * The engine hands this to {@link AnalysisConfig.onStaleAnalysis} together
 * with the rebuild that fixes it, so you decide when the work runs.
 *
 * @public
 */
export interface StaleAnalysis {
  /** This index holds terms that are out of date. */
  indexName: string
  /** The index was built with this language module. */
  language: string
  /** The index recorded this revision when it was written, and `null` for an index written before revisions existed. */
  storedRevision: string | null
  /** The language module carries this revision now. */
  currentRevision: string
  /** The rebuild reindexes this many documents. */
  documentCount: number
}

/**
 * What the engine does when an index's stored terms no longer match the
 * analysis its language module produces.
 *
 * A stale index answers text queries from terms an older analysis wrote, and
 * every such result reports `analysisStale`. Rebuilding fixes it, and this
 * setting controls whether the engine starts that work itself.
 *
 * @public
 */
export interface AnalysisConfig {
  /** `auto` rebuilds a stale index in the background, and `manual` leaves it to you. The engine rebuilds automatically by default. */
  rebuild?: 'auto' | 'manual'
  /**
   * Called once for each stale index the engine finds.
   *
   * @param index - The index that is stale, and how far behind it is.
   * @param rebuild - Starts the rebuild and resolves once every partition
   * carries current terms. Under `manual` nothing rebuilds until you call it.
   */
  onStaleAnalysis?(index: StaleAnalysis, rebuild: () => Promise<void>): void | Promise<void>
}

/**
 * Write-ahead logging and checkpointing, which recover the writes made since
 * the last snapshot.
 *
 * The `wal` tier logs every mutation before applying it, so a crash costs
 * nothing once the log replays. The `snapshot` tier writes whole partitions on
 * an interval, which is cheaper to run and loses whatever arrived after the
 * last write.
 *
 * @public
 */
export interface DurabilityConfig {
  /** `wal` logs every mutation, and `snapshot` writes whole partitions on an interval. */
  tier?: 'wal' | 'snapshot'
  /** The engine writes the log and its checkpoints into this directory. */
  directory?: string
  /** `sync` flushes before a write resolves, and `async` flushes on the interval below. */
  mode?: 'sync' | 'async'
  /** In `async` mode the engine flushes this many milliseconds apart. */
  flushIntervalMs?: number
  /** The log rolls over to a new segment once it reaches this size. */
  segmentMaxBytes?: number
  /** The engine checkpoints this many milliseconds apart, which shortens the replay a restart has to do. */
  checkpointIntervalMs?: number
  /** This many mutations trigger a checkpoint before the interval elapses. */
  checkpointMutationThreshold?: number
  /**
   * The engine merges a partition's checkpoint segments once that partition
   * holds more than this many of them, 12 by default. The value is a whole
   * number of segments.
   */
  compactionThreshold?: number
  /**
   * A checkpoint rewrites at most this many bytes of existing segment files to
   * drop the copies of removed and replaced documents, 268,435,456 by default.
   * Beyond that budget, each partition whose removed share exceeds 0.2 still
   * rewrites one segment, so every such partition shrinks at every checkpoint.
   * The value is a whole number of bytes of at least 1. The snapshot tier
   * accepts it and writes each changed partition whole, so the budget applies
   * to the write-ahead log tier.
   */
  rewriteBytesPerCheckpoint?: number
}

/**
 * Which queries the main copy of an index answers once the index holds worker
 * copies. Under `lone`, the main copy answers a query the engine receives
 * while no copy holds one, on an index of at most 50,000 documents. Once
 * every copy is busy, it also answers one query per turn of the event loop.
 * Under `none`, every query on an index that holds copies goes to one of
 * them, while the main copy still answers a query on an index whose copies
 * are loading.
 *
 * @public
 */
export type MainCopyQueries = 'lone' | 'none'

/**
 * How the engine holds worker copies of its indexes, and how many threads
 * they may use.
 *
 * A small index answers fastest on the main thread. Once an index holds as
 * many documents as the copy threshold, the engine loads a copy of it onto
 * every worker thread, and each query then runs whole on the copy with the
 * fewest queries in flight. The same switch governs the vector search pool.
 *
 * @public
 */
export interface WorkerConfig {
  /**
   * Whether the engine may hold worker copies and a vector search pool. It is
   * on everywhere but a browser page. Set it to false to hold the process to
   * one thread, which leaves both pools absent. Where a bundler folds
   * `@delali/narsil` into an application bundle, the engine finds no worker
   * entry: left unset, it answers on one thread and prints one warning, and
   * set to true, `createNarsil` throws `CONFIG_INVALID`.
   */
  enabled?: boolean
  /**
   * The keyword copies and the vector search pool share this many threads
   * between them, half each, in an embedded engine, so a budget of 4 gives 2
   * keyword copies and 2 vector search workers. The HTTP server holds a copy
   * on every one of them and receives requests there. An embedded engine takes
   * the host's cores minus one by default, which leaves a core for the
   * thread that calls the engine, while the HTTP server takes one thread for each core,
   * because its main thread answers no searches. Both defaults stay between 2
   * and 8. The engine caps a value that you set at 31, which is how many
   * scratch slots the shared vector arena reserves.
   */
  count?: number
  /** An index gains worker copies once it holds this many documents, 1,000 by default. */
  promotionThreshold?: number
  /**
   * The engine drops an index's copies after this many milliseconds without a
   * read or a write, five minutes by default, and loads them again on the
   * next request while the main copy answers it. It may not exceed
   * `lifecycle.idleTimeoutMs`, and where it is unset the copies take the
   * smaller of five minutes and that interval.
   */
  idleTimeoutMs?: number
  /**
   * Which queries the main copy answers, `lone` by default. Set `none` where
   * the main thread also serves other work of the host, such as HTTP requests,
   * because a query answered on the main copy then delays every other request
   * waiting on that thread. A server created with `createServer` sets `none` on
   * an engine that leaves this unset.
   */
  mainCopyQueries?: MainCopyQueries
  /**
   * Each worker imports this module on start-up, which is how a worker reaches
   * a custom tokeniser or language. Give an absolute path or a URL, such as
   * `new URL('./bootstrap.js', import.meta.url).href`, because a worker
   * resolves a relative specifier against the directory of the Narsil package. A relative
   * value raises `CONFIG_INVALID`.
   */
  bootstrapModule?: string
  /**
   * The engine sends a worker a probe once the worker has given no answer for
   * this many milliseconds, 10,000 by default. A worker answers a probe as
   * soon as its thread is free, so a worker with a long queue keeps answering
   * and stays in the pool. It must be less than `silenceBeforeRetirementMs`.
   */
  silenceBeforeProbeMs?: number
  /**
   * The engine retires a worker once the worker has answered neither a
   * request nor a probe for this many milliseconds, 90,000 by default, and
   * starts a replacement for it. When a retired worker stays silent after the
   * engine asks it to leave, the engine stops its thread. The engine leaves a
   * thread that still holds HTTP connections running in the background,
   * because stopping that thread would end the whole process, and
   * `maxThreadsLeftRunning` limits how many such threads exist at once.
   */
  silenceBeforeRetirementMs?: number
  /**
   * How many retired threads, each still holding HTTP connections, can run in
   * the background while the engine keeps starting replacements, 1 by
   * default. Each such thread keeps its copy of every index and its sockets,
   * so the engine holds at most this many threads beyond those of a full
   * worker pool. Once more threads than this run in the background, the
   * engine replaces no retired thread and starts no new pool until one of
   * them exits, and the main thread and the remaining request threads answer
   * every request meanwhile. Set it to 0 so that a thread left running gains
   * a replacement only once it exits.
   */
  maxThreadsLeftRunning?: number
}
