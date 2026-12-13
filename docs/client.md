# Client

`@delali/narsil/client` reaches a Narsil server over HTTP under the method names the embedded engine uses.

```ts
import { createNarsilClient } from '@delali/narsil/client'

const client = createNarsilClient({ url: 'http://localhost:9876' })

const results = await client.query('movies', { term: 'matrix', fields: ['title'] })
```

That call takes the arguments [`query`](full-text-search.md#basic-queries) takes on an embedded engine, and it answers with the same `QueryResult`. Every other method follows the same rule, so a module written against an engine moves to a server when you change what it imports.

Use [`client.multiQuery`](multi-search.md) to search several indexes in one request. The client returns one answer per search unless you set `mode` to `merged` for one ranked page.

HTTP forces two differences. Every method takes per-call request settings as a last argument, which hold the signal, the deadline, and any extra headers. The operations that run long enough for the server to answer first come back with a task record while the work carries on, so you follow that record instead of awaiting the work.

A program in another language reaches the same routes through the [Python client](python-client.md) or the [Go client](go-client.md), which follow the same failover rules.

The client sends through `fetch` and imports no Node built-in, so it runs in a browser, in Node, and in an edge function. `scripts/check-browser-bundle.mjs` walks its import graph on every build so that a Node import cannot reach it unnoticed.

## Building one

<!-- example setup
import { createNarsilClient } from '@delali/narsil/client'
-->
```ts
const client = createNarsilClient({
  url: 'https://search.example.com',
  apiKey: process.env.NARSIL_API_KEY,
  timeoutMs: 10_000,
})
```

Only `url` is required.

| Option | What it does |
| --- | --- |
| `url` | The server answers at this address. Pass an `http` or `https` URL, or a path such as `/search-api` that a browser resolves against the page that it loaded from. A path works in a browser alone, because Node has no page to resolve it against. Pass a list of addresses, such as one for every node in a cluster, so that the client moves a request on to the next address when one fails, as [Reach every node from the client](cluster.md#reach-every-node-from-the-client) describes. An empty list, or any other value, raises `CONFIG_INVALID`. |
| `urlSkipMs` | After an address in the list refuses a connection, the client skips it for this many milliseconds, 1,000 unless you say otherwise, and twice as long after each further refusal. |
| `maxUrlSkipMs` | The client never skips an address for longer than this many milliseconds, 30,000 unless you say otherwise. A value below `urlSkipMs` raises `CONFIG_INVALID`. |
| `apiKey` | The client sends this as `authorization: Bearer <key>`, which a server reads in its `onRequest` hook. For any other scheme, set the header yourself through `headers`. |
| `headers` | The client sends these with every request, and a per-call header of the same name replaces one. |
| `timeoutMs` | The client waits this many milliseconds for an answer on each try, and 30,000 unless you say otherwise. Pass 0 so that it waits for as long as the server takes. |
| `fetch` | The client sends through this instead of the global `fetch`, which is what a proxy agent or a test stub needs. |
| `maxResponseBytes` | The client stops reading an answer past this many bytes and fails with `CLIENT_INVALID_RESPONSE`, rather than holding the rest. Leave it out to read whatever the server sends. |

The client opens no connection, and it holds no state beyond the capabilities it reads once, so nothing needs closing. Keep one for the application's lifetime.

## How the client tries a read again

The client treats every `GET` as a read, along with `query`, `multiQuery`, `preflight`, `suggest`, `listDocuments`, and `getMultiple`. The client tries a read once more when every address has failed its connection or answered 502, 503, or 504. A client with one address sends that read twice, while a client with a list of N addresses can send N + 1 requests.

The client takes no extra try for a write, because the first request can have taken effect before the connection failed. A read that times out on any address also takes no extra try, although it can still move on to the next address in a list. When you abort the signal, the call fails with `CLIENT_REQUEST_ABORTED` and the client sends no further request. `timeoutMs` applies to each try, so a read can take up to N + 1 times that limit.

## Settings for one call

Every method takes `signal`, `timeoutMs`, `headers`, and `maxResponseBytes` last. Aborting the signal fails the call with `CLIENT_REQUEST_ABORTED`, and it stops the HTTP request as well.

<!-- example setup
import { createNarsilClient } from '@delali/narsil/client'
const client = createNarsilClient({ url: 'http://localhost:9876' })
-->
```ts
const controller = new AbortController()
const results = await client.query('movies', { term: 'matrix' }, { signal: controller.signal, timeoutMs: 2000 })
```

`maxResponseBytes` applies only to an error answer from `snapshot` and `exportDocuments`, because both methods return the server's body to you as a stream.

Six methods send or receive a corpus or a whole index, so `importDocuments`, `startImport`, `snapshot`, `restore`, `exportDocuments`, and `importDocumentExport` set no separate deadline. Each of them waits for as long as the server takes, until you set `timeoutMs` on the client or on the call.

## Errors

When the server rejects a request, the client throws a `NarsilError` with the server's error code and the HTTP status in `details.status`. An independent multi-search can succeed even if one query fails, so check each entry in `results` for an `error`.

<!-- example setup
import { createNarsilClient } from '@delali/narsil/client'
const client = createNarsilClient({ url: 'http://localhost:9876' })
-->
```ts
import { ErrorCodes, NarsilError } from '@delali/narsil/client'

try {
  await client.insert('movies', { title: 42 })
} catch (err) {
  if (err instanceof NarsilError && err.code === ErrorCodes.DOC_VALIDATION_FAILED) {
    console.error(err.message, err.details)
  }
}
```

A server's `onRequest` hook rejects a request under a code that the hook chooses, such as `UNAUTHORIZED`, and the client passes that code through unchanged.

Seven codes come from the client side, and no server sends one. They are exported as `ClientErrorCodes`.

| Code | The client raises it when |
| --- | --- |
| `CLIENT_CONNECTION_FAILED` | `fetch` could not reach the server. |
| `CLIENT_REQUEST_TIMEOUT` | The deadline passed before the answer arrived. |
| `CLIENT_REQUEST_ABORTED` | The caller aborted the signal. |
| `CLIENT_INVALID_RESPONSE` | The answer holds no JSON, or not the shape the route documents, which is what a proxy's error page produces. |
| `CLIENT_TASK_TIMEOUT` | The wait passed `waitTimeoutMs` while the task kept running. |
| `CLIENT_UNEXPECTED_ERROR` | Something on this side threw a failure the client cannot place, which is a fault in the library rather than an answer from a server. The React bindings raise this one; the client itself never does. |
| `SYNC_ANALYSIS_UNAVAILABLE` | A synced device lacks the language, the tokenizer, or the stop words of the server's index, so it keeps its copy. See [Device sync](device-sync.md#the-snapshot). |

For a lookup by ID, `get` returns `undefined` for an unknown document, while `getTask` returns `null` for an unknown task.

The client writes `details.url`, the full address that it sent to, where a request never completes. It writes `details.route`, the path alone, where it rejects a well-formed answer, because that check runs once the request is over.

## Loading a corpus

`importDocuments` encodes the documents as NDJSON, sends them in one request, and answers once the whole load has finished. It takes a string or a byte array as well, so NDJSON you read from a file needs no re-encoding.

<!-- example setup
import { createNarsilClient } from '@delali/narsil/client'
const client = createNarsilClient({ url: 'http://localhost:9876' })
declare const documents: Record<string, unknown>[]
-->
```ts
const result = await client.importDocuments('movies', documents)
console.log(result.indexed, result.failed, result.errors)
```

One bad record never abandons the rest, because the server notes each failure and carries on. `failed` counts every refusal, while `errors` lists the first 100 of them, which is the server's `maxImportErrors` limit. `errorsTruncated` marks a list cut short. The server's `maxImportBytes` limit refuses a body over 100 MB with `PAYLOAD_TOO_LARGE`.

Where a load would outlast a proxy's response timeout, start a task instead and follow it.

<!-- example setup
import { createNarsilClient } from '@delali/narsil/client'
const client = createNarsilClient({ url: 'http://localhost:9876' })
declare const documents: Record<string, unknown>[]
-->
```ts
const task = await client.startImport('movies', documents)
const finished = await client.waitForTask(task.id, {
  onProgress: record => console.log(record.progress?.bytesProcessed, 'of', record.progress?.bytesTotal),
})
```

## Snapshots and exports

`snapshot` and `exportDocuments` return the server's answer as a stream of bytes, so you can write a whole index to a file without holding it in memory. `restore` and `importDocumentExport` each take a byte array or a stream. Once the server holds the whole upload, each of them resolves with a task record to follow.

<!-- example setup
import { createNarsilClient } from '@delali/narsil/client'
const client = createNarsilClient({ url: 'http://localhost:9876' })
-->
```ts
import { createWriteStream, openAsBlob } from 'node:fs'
import { Writable } from 'node:stream'

const archive = await client.snapshot('movies')
await archive.pipeTo(Writable.toWeb(createWriteStream('./movies.tar')))

const saved = await openAsBlob('./movies.tar')
const task = await client.restore('movies', saved.stream())
await client.waitForTask(task.id)
```

An older server answers the export routes with 404, so check `supports(DOCUMENT_EXPORT_CAPABILITY)` before you call `exportDocuments` or `importDocumentExport`. The [server guide](http-server.md#snapshots-and-exports) covers the upload limit and the shape of an import's result.

## Following a task

Seven operations execute as tasks: an import started through `startImport`, `restore`, `importDocumentExport`, `rebalance`, `optimizeVectors`, `rebuildAnalysis`, and `changeAnalysis`. Each answers straight away with a record holding an `id`, a `status`, and, for an import alone, a `progress` object.

`waitForTask` polls until the task reaches `succeeded`, `failed`, or `cancelled`, then returns the record it ended on. A failed task comes back with its `error` set while the call throws nothing, because a part-finished import still reports what it indexed. Read the status you get back.

| Option | What it does |
| --- | --- |
| `pollIntervalMs` | The client asks again this often, and every 250 ms unless you say otherwise, which is how often a running import writes its progress. |
| `waitTimeoutMs` | The wait fails with `CLIENT_TASK_TIMEOUT` after this long while the task keeps running. It waits for as long as the task takes unless you set this. |
| `onProgress` | The client calls this each time the record changes, and never twice for the same figures. |

`cancelTask` asks a running task to stop. The work stops between units, so the task reaches `cancelled` only once it has stopped, and a request that comes too late leaves it `succeeded`. Whatever the task had already written stays written.

`listTasks` pages through the records the server still holds, newest first, and filters them by index, type, and status.

<!-- example setup
import { createNarsilClient } from '@delali/narsil/client'
const client = createNarsilClient({ url: 'http://localhost:9876' })
-->
```ts
const page = await client.listTasks({ indexName: 'movies', status: ['running'], limit: 50 })
```

A page holds 20 records unless `limit` sets another size. `next` holds the offset the following page starts at, and it comes back null on the last page. The server's default store keeps 1,000 records and drops the oldest finished ones first, counting a cancelled task as finished, so `getTask` answers `null` once a record has gone. A [`taskStore`](http-server.md#tasks) that you supply receives a time to live with every write: 24 hours for a running record, and an hour for a finished one.

## Asking what a server serves

`version` reports the build the server was stamped with, while `isAlive` and `isReady` report the two probes. Readiness turns false while a server starts up, and again once it starts draining. All three answer without credentials.

`supports` reports whether the server serves an optional route. Check it before calling a route an older server would refuse with 404.

<!-- example setup
import { createNarsilClient } from '@delali/narsil/client'
const client = createNarsilClient({ url: 'http://localhost:9876' })
declare const documents: Record<string, unknown>[]
-->
```ts
import { ASYNC_IMPORT_CAPABILITY } from '@delali/narsil/client'

if (await client.supports(ASYNC_IMPORT_CAPABILITY)) {
  await client.startImport('movies', documents)
}
```

The client reads the answer once and keeps it, because a server cannot take on a capability without restarting. A server that predates the endpoint itself answers 404, and the client then reports a server with no capabilities.

## Every method

| Group | Methods |
| --- | --- |
| Indexes | `createIndex`, `listIndexes`, `dropIndex`, `getStats`, `getPartitionStats`, `clear`, `open`, `close`, `updateSynonyms`, `getSynonyms`, `updateBM25` |
| Documents | `insert`, `get`, `has`, `put`, `update`, `remove`, `countDocuments`, `waitForWrites` |
| Bulk | `insertBatch`, `updateBatch`, `removeBatch`, `getMultiple`, `listDocuments`, `importDocuments`, `startImport` |
| Search | `query`, `multiQuery`, `preflight`, `suggest` |
| Tasks | `getTask`, `listTasks`, `cancelTask`, `waitForTask` |
| Maintenance | `checkpoint`, `snapshot`, `restore`, `exportDocuments`, `importDocumentExport`, `vectorMaintenanceStatus`, `compactVectors`, `optimizeVectors`, `rebalance`, `updatePartitionConfig`, `rebuildAnalysis`, `changeAnalysis`, `getMemoryStats` |
| Server | `version`, `capabilities`, `supports`, `isAlive`, `isReady` |

`createIndex` takes whatever JSON can express of the engine's configuration. A custom tokeniser, a stop-word function, and an embedding adapter are all functions, so name a language and a server-registered adapter instead. The [HTTP server guide](http-server.md) covers the `embeddingAdapters` option a server registers those under.

A query reranks over HTTP the same way, by the name of a rerank adapter that the server registered through its `rerankAdapters` option, so `client.query('movies', { term: 'matrix', rerank: { adapter: 'cohere', fields: ['title'] } })` returns the order that an embedded engine returns. See [Reranking](reranking.md).

The client encodes every index name and document id it puts in a path, and the server decodes each segment, so the server finds the document that an id holding a slash, a space, or an accent names.

The engine reads a vector as a number array or a `Float32Array`, in a document field and in a query alike, and JSON writes a `Float32Array` as an object keyed by index. The client converts one to the numbers it holds before it sends, so either form reaches the server as a vector.

## In a React application

The [React guide](react.md) covers `@delali/narsil/react`, which gives these methods to components as hooks. Two components asking for the same thing send one request between them. A search re-runs as its parameters change, and `useImport` follows a load from the component that started it.
