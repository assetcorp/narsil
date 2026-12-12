# Errors

The engine throws a `NarsilError` for every failure, which carries a stable string `code`, a message written for a person to read, and a `details` object holding the values that produced the failure. The package exports the engine's codes as `ErrorCodes`. Match on the code, because the message can change between releases.

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
import { ErrorCodes, NarsilError } from '@delali/narsil'

try {
  await narsil.insert('products', { title: 42 })
} catch (err) {
  if (err instanceof NarsilError && err.code === ErrorCodes.DOC_VALIDATION_FAILED) {
    console.error(err.message, err.details)
  }
}
```

The codes in this table are the ones that callers handle most often:

| Code | Thrown when |
| --- | --- |
| `INDEX_NOT_FOUND` / `INDEX_ALREADY_EXISTS` | An operation names an unknown index, or `createIndex` reuses a name. |
| `DOC_NOT_FOUND` / `DOC_ALREADY_EXISTS` | A read, update, or removal names an unknown id, or an insert reuses one. |
| `DOC_VALIDATION_FAILED` / `DOC_MISSING_REQUIRED_FIELD` | A document does not match the schema or omits a required field. |
| `SEARCH_INVALID_FIELD` / `SEARCH_INVALID_FILTER` / `SEARCH_INVALID_CURSOR` | A query names an unknown field, passes a malformed filter, or replays a bad cursor. |
| `SEARCH_WORK_CAP_EXCEEDED` | The engine stops a search before it checks every candidate, because the work on its pattern tests and phrases passes the cap in the `patternWorkCap` engine setting. The HTTP server answers this error with status 400. When a node raises it, a cluster coordinator fails the whole query, whatever the value of `allowPartialResults`. See [Pattern tests](filters-facets-and-pagination.md#pattern-tests) and [Phrase search](full-text-search.md#phrase-search). |
| `SEARCH_INVALID_PHRASE` | A phrase holds more than 32 words, a query holds more than 32 phrases, or a phrase targets an index with `trackPositions` off. The HTTP server answers this error with status 400. When a node raises it, a cluster coordinator fails the whole query, whatever the value of `allowPartialResults`. See [Phrase search](full-text-search.md#phrase-search). |
| `SEARCH_PHRASE_NOT_READY` | A phrase targets an index with a `string[]` field whose terms are stale, or a cluster index on a node that registers a specification version below 1.1. A browser also raises it for a term with a quote character when it can't download the code that matches a phrase. Retry once the rebuild, the upgrade, or the download can finish. Where the error message says that somebody has to start a rebuild, call `rebuildAnalysis`. The HTTP server answers this error with status 503. When a node raises it, a cluster coordinator fails the whole query, whatever the value of `allowPartialResults`. See [Phrase search](full-text-search.md#phrase-search). |
| `BM25_NOT_READY` | A cluster refuses a change of the BM25 setting, a new index that sets `fields`, a search that sets a pair, or a search on an index that holds `fields` or a live change, because a node has a specification version below 1.1. The HTTP server answers this error with status 503, so you can retry once every node has upgraded. See [BM25 parameters](full-text-search.md#bm25-parameters). |
| `ANALYSIS_CHANGE_REPLACED` | A later change or a restore replaces an analysis change that is still building, or a restore of the index is in flight when a change starts or reaches its switch. The HTTP server answers this error with status 409. See [Changing an index's analysis](full-text-search.md#changing-an-indexs-analysis). |
| `ANALYSIS_REBUILD_MEMORY_EXCEEDED` | A second copy of an index's terms does not fit in memory, so the index keeps its settings. The HTTP server answers this error with status 507. |
| `ANALYSIS_CHANGE_NOT_READY` | An index has a previous analysis change with no durable checkpoint yet, or a cluster has a node below specification version 1.1. The HTTP server answers this error with status 503, so you can retry. |
| `ANALYSIS_GENERATION_MISSING` | A node holds another generation of an index's settings than a search asks for, and a second run of the search meets the same refusal. The HTTP server answers this error with status 503, so you can retry. |
| `VECTOR_DIMENSION_MISMATCH` | A vector's length differs from the field's declared dimension. |
| `EMBEDDING_FAILED` / `EMBEDDING_CONFIG_INVALID` | An adapter call fails, or the embedding configuration is contradictory. |
| `RERANK_FAILED` | A rerank adapter throws, outlasts `rerankTimeout`, or returns a list of another length or a score that is not a finite number. The HTTP server answers it with status 503. See [Reranking](reranking.md#writing-an-adapter). |
| `RERANK_CONFIG_INVALID` | A query's `rerank` gives an adapter that the engine has not registered, a field that is not text, a field more than once, a window outside 1 to `maxRerankWindow`, a window above the `hybrid.depth` that a hybrid query sets, or no query text. The HTTP server answers it with status 400. |
| `PARTITION_CAPACITY_EXCEEDED` / `PARTITION_REBALANCING_BACKPRESSURE` | An insert passes the capacity cap, or a config change collides with a running reshape. |
| `RESTORE_MEMORY_EXCEEDED` | A `restore` would need more JavaScript heap or more process memory than the process has free, so the engine keeps any existing index and creates no new one. The HTTP server answers this error with status 507. See [Snapshots and restore](persistence-and-durability.md#snapshots-and-restore). |
| `MEMORY_WRITE_BLOCKED` | The engine refuses an insert or an update because the write could take the process past its memory limit. The `reason` in `details` is `memory_full` while the engine's memory is above the block level, `write_would_fill_memory` where a document would carry it there, and `write_exceeds_memory` where a document cannot fit even in an idle engine. The engine accepts removes, searches, and reads throughout, so remove documents to free memory, then retry. The HTTP server answers this error with status 429. See [The memory write block](observability.md#the-memory-write-block). |
| `INDEX_REOPEN_CAPACITY_EXHAUSTED` | The number of callers waiting for one index to reopen goes over `lifecycle.maxReopenWaiters`. See [Index lifecycle](persistence-and-durability.md#index-lifecycle). |
| `INSTANCE_SHUT_DOWN` | A caller uses an instance after its `shutdown()`, and the HTTP server returns status 503 for that call. |
| `LANGUAGE_NOT_SUPPORTED` | An index config names a language module that the caller never imports. |
| `COORDINATOR_DEPENDENCY_MISSING` / `TRANSPORT_DEPENDENCY_MISSING` | The etcd coordinator or the gRPC transport cannot load its optional peer package. See [Build a node](cluster.md#build-a-node). |
| `NATIVE_DEPENDENCY_MISSING` | A React Native app calls `createNarsil` from `@delali/narsil-react-native` in a build without the package's native module, such as Expo Go. `createNarsil` rejects with the same code on a 32-bit x86 Android device, because the package has no library for that architecture. Make a development build, as [React Native](react-native.md#set-up-an-expo-app) describes. |
| `SYNC_DURABILITY_REQUIRED` / `SYNC_BACKUP_STORE_REQUIRED` | A caller turns device sync on in an engine without write-ahead log durability, or in a cluster without a backup store. The HTTP server answers either one with status 409. See [Device sync](device-sync.md#serve-sync-from-the-server). |
| `SYNC_NOT_READY` | A caller turns device sync on, or a device connects, while a cluster node runs a release that can't serve the feed. The HTTP server answers this error with status 503. |
| `SYNC_NOT_ENABLED` | A device asks for the snapshot or the feed of an index with sync off. The HTTP server answers this error with status 404. |
| `SYNC_SNAPSHOT_PREPARING` | A cluster node is taking the backup that a device's snapshot needs. The HTTP server answers this error with status 503 and a `Retry-After` header. |
| `CHANGES_DURABILITY_REQUIRED` / `CHANGES_BACKUP_STORE_REQUIRED` | A caller turns change capture on in an engine without write-ahead log durability, or in a cluster without a backup store. The HTTP server answers either one with status 409. See [Change capture](change-capture.md#turn-capture-on). |
| `CHANGES_NOT_READY` | A caller turns change capture on, or a subscriber connects, while a cluster node runs a release that can't serve the feed. The HTTP server answers this error with status 503. |
| `CHANGES_NOT_ENABLED` | A subscriber asks for the feed, or a program asks for the changes, of an index with change capture off. The HTTP server answers this error with status 404. |
| `CHANGES_PREVIOUS_DOCUMENT_REQUIRED` | A subscription holds a filter on an index with `previousDocument` off. The change feed closes with code 4409 and this code as the reason. See [Filters](change-capture.md#filters). |
| `CHANGES_EXPORT_PREPARING` | A cluster node is taking the backup that a document export of an index with change capture on needs. The HTTP server answers this error with status 503 and a `Retry-After` header. |
| `CHANGES_INVALID_POSITIONS` | A program asks the engine for changes with a malformed epoch, with one of the epoch and the positions without the other, or with a list of positions that leaves out a partition, repeats one, or holds a partition that the index lacks. The HTTP server answers this error with status 400. |
| `QUERY_SUGGESTIONS_NOT_ENABLED` | A caller records a search, builds suggestions, or reads a preview for an index with popular query suggestions off. The HTTP server answers this error with status 404. See [Popular query suggestions](query-suggestions.md). |
| `CONFIG_INVALID` | A configuration value is out of range or contradictory, or the HTTP server cannot load `uWebSockets.js`. A browser app also gets it when it creates or loads an index with a pattern field before it registers the pattern search code, or an index with a `partial` field before it registers the partial-word search code. The engine also raises it for a `partial` field in an index whose `surfaceForms` setting is off. |

The HTTP server raises separate codes for a request that never reaches the engine, such as `INVALID_JSON`, `PAYLOAD_TOO_LARGE`, and `TOO_MANY_REQUESTS`, which `ServerErrorCodes` exports. The [client](client.md#errors) raises six more when a request cannot reach a server at all, or when nothing in the response explains what went wrong, and a synced device raises `SYNC_ANALYSIS_UNAVAILABLE`, which `ClientErrorCodes` exports with the other six. `NarsilError.code` covers all three sets, and it takes any other string as well, because a server's `onRequest` hook rejects a request under a code that the hook chooses, and the client passes that code through unchanged.
