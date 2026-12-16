# Mastra

`@delali/narsil-mastra` gives a Mastra agent a vector store that keeps its embeddings in Narsil. `NarsilVector` implements Mastra's `MastraVector` class, so Mastra's memory, its retrieval tools, and the app's code can create indexes, write vectors with metadata, and find the nearest vectors under a metadata filter. This guide covers the store's settings, how it lays out an index, its filters, its write limits, and the errors that it raises.

```bash skip
pnpm add @delali/narsil-mastra @delali/narsil @mastra/core
```

The store accepts `@mastra/core` from 1.89.0 up to the next major version.

## Create the store

Pass an engine from `createNarsil()` to keep the vectors in the agent's process, or a client from `createNarsilClient()` to keep them on a [Narsil server](http-server.md). The store builds no connection and reads nothing until its first call.

```ts
import { createNarsil } from '@delali/narsil'
import { createNarsilClient } from '@delali/narsil/client'
import { NarsilVector } from '@delali/narsil-mastra'

const embedded = new NarsilVector({ id: 'knowledge', narsil: await createNarsil() })

const remote = new NarsilVector({
  id: 'knowledge',
  narsil: createNarsilClient({ url: 'http://localhost:9876' }),
  metadataSchema: { source: 'verbatim', page: 'number' },
})
```

| Setting | What it does |
| --- | --- |
| `id` | Mastra registers the store under this id. |
| `narsil` | The store keeps its indexes in this engine or on the server behind this client. Any other value raises `CONFIG_INVALID`. |
| `metadataSchema` | Every index that the store creates declares these metadata keys, so that a filter can test them. The store always adds `thread_id` and `resource_id` as `verbatim`, because Mastra's memory filters by them. |
| `maxRequestBytes` | The store splits each write, delete, and read of stored documents into requests of at most this many bytes of JSON. It defaults to 4 MiB, and a value below 64 KiB raises `CONFIG_INVALID`. Lower it when a server sets its body limit below 4 MiB. |

## Indexes

`createIndex` takes the index name, the dimension, and the metric, which is `cosine` unless you pass `euclidean` or `dotproduct`. It also takes `metadataSchema` and `metadataIndexes`, which declare more metadata keys for that index alone.

<!-- example setup
import { NarsilVector } from '@delali/narsil-mastra'
declare const store: NarsilVector
-->
```ts
await store.createIndex({
  indexName: 'handbook',
  dimension: 1536,
  metric: 'cosine',
  metadataSchema: { source: 'verbatim', page: 'number', tags: 'verbatim[]' },
  metadataIndexes: ['team'],
})
```

The index holds one document for each vector. The store keeps the metadata object under a field called `metadata`, and it calls the vector field after the metric, such as `vector_cosine`, so that `describeIndex` can read the metric back from the schema. A key in `metadataIndexes` becomes a `verbatim` key unless `metadataSchema` gives it another type. Each declared key takes one of Narsil's [field types](indexes-and-documents.md#indexes), and the store keeps every other metadata key as written without declaring it. An index name has to start with a letter or a digit and hold only letters, digits, dots, underscores, and hyphens. The dimension can be any whole number from 1 to 4,096.

When an index of that name exists already with the same dimension, `createIndex` keeps it. Mastra logs a warning when the metric differs, and the store logs a warning for every metadata key that the existing index lacks or declares with another type, because filters follow the index's declarations until you drop and recreate the index. An existing index with another dimension raises a `MastraError` whose id ends in `DIMENSION_MISMATCH`.

`listIndexes` returns every index of the engine or server. `describeIndex` returns the dimension, the metric, and the vector count, and it raises `CONFIG_INVALID` for an index that a vector store did not create. `deleteIndex` drops the index and every vector in it, and dropping a missing index does nothing.

## Write vectors

`upsert` writes up to 10,000 vectors in one call, each with an optional metadata object and an optional id. It generates a UUID for each vector that `ids` leaves out, and it returns every id in order. A vector whose id the index holds already replaces the stored vector and its metadata whole.

<!-- example setup
import { NarsilVector } from '@delali/narsil-mastra'
declare const store: NarsilVector
declare const embeddings: number[][]
-->
```ts
const ids = await store.upsert({
  indexName: 'handbook',
  vectors: embeddings,
  ids: ['leave-policy#1', 'leave-policy#2'],
  metadata: [
    { source: 'leave-policy.md', page: 1, text: 'Each employee takes 25 days of leave a year.' },
    { source: 'leave-policy.md', page: 2, text: 'Unused leave carries over until the end of March.' },
  ],
  deleteFilter: { source: 'leave-policy.md' },
})
```

Pass `deleteFilter` to replace the chunks of a document that you have edited. The store removes every vector that the filter matches and writes the new vectors in the same call, so a shorter document leaves no stale chunk behind. A `deleteFilter` that matches more than 10,000 vectors raises `CONFIG_INVALID` before the store writes anything.

The store checks every vector and every metadata object before it writes anything. A vector of the wrong length raises `VECTOR_DIMENSION_MISMATCH`, while a vector that holds `NaN` or `Infinity`, metadata that is not a plain object, and a duplicate id each raise `DOC_VALIDATION_FAILED`. The store writes metadata as plain JSON, so it stores a `Date` as its ISO 8601 text and drops a key set to `undefined`. It raises `DOC_VALIDATION_FAILED` for any other value that JSON can't hold as written, such as a `Map`, a class instance, a `BigInt`, `NaN`, or an object that refers to itself, so an engine and a server store the same metadata. More than 10,000 vectors raises `CONFIG_INVALID`, so split a larger corpus into calls of 10,000 or fewer. Sparse vectors raise a `MastraError` with the id `MASTRA_VECTOR_NARSIL_UPSERT_SPARSE_VECTORS`, because Narsil stores dense vectors alone.

Narsil can refuse a document that passes those checks, such as a declared `number` key that holds text. The store then undoes the rest of the call: it removes the vectors that it added, restores the vectors that it replaced, and writes back the vectors that `deleteFilter` removed, so the index holds what it held before the call. The error gives the first refused id and carries Narsil's code. If an undo step fails as well, the error lists up to 100 ids that can hold the new values, together with their count.

One store sends its writes to an index one call at a time, so two `upsert` calls on the same ids end with the values of the later call. Separate stores, and separate processes, write without that ordering. Before it undoes a refused write, the store reads each document back, and it leaves alone any document that another store has written since. Because Narsil has no conditional write, a write that arrives between that read and the undo can still lose to it, so give each process a separate set of ids where you can. The store undoes a refused write from the process that sent it, so a crash during a write can leave part of that write in the index.

## Query

`query` returns the `topK` nearest vectors, 10 unless you say otherwise, best match first, with each one's id, score, and metadata. Pass `includeVector: true` to receive each vector as well. On an engine, a `topK` above 10,000 raises `SEARCH_RESULT_WINDOW_EXCEEDED`. A server raises `INVALID_REQUEST` for a `topK` above its `limits.maxResultWindow`, which is 10,000 unless the server sets another value. A query vector of the wrong length raises `VECTOR_DIMENSION_MISMATCH`.

<!-- example setup
import { NarsilVector } from '@delali/narsil-mastra'
declare const store: NarsilVector
declare const question: number[]
-->
```ts
const matches = await store.query({
  indexName: 'handbook',
  queryVector: question,
  topK: 5,
  filter: { source: 'leave-policy.md', page: { $lte: 3 } },
})
for (const match of matches) console.log(match.id, match.score.toFixed(3), match.metadata?.text)
```

A higher score always means a closer vector. Under `cosine`, the score is the cosine similarity, from -1 to 1. Under `dotproduct`, it is the inner product. Under `euclidean`, it is `1 / (1 + distance)`, which is 1 for an identical vector and falls towards 0 with distance. Narsil compares the query with every vector until an index holds 1,024 vectors. From then on, it searches an HNSW graph, which can miss a few of the true nearest vectors, as [Vector search](vector-search.md) describes.

## Filters

`query`, `updateVector`, `deleteVectors`, and the `deleteFilter` of `upsert` take Mastra's filter syntax, in which each operator starts with `$`. A filter can test only the keys that the index declares, so a filter on any other key raises `SEARCH_INVALID_FIELD`. Reach a nested key with a dotted path, such as `'author.team'`, after you declare it as a nested object in `metadataSchema`.

| Operator | What it matches |
| --- | --- |
| `{ key: value }` and `$eq` | The value. On a list key, a list that holds the value. `null` matches a vector that lacks the key. |
| `$ne` | Every vector except those that `$eq` matches, including a vector that lacks the key. |
| `$gt`, `$gte`, `$lt`, `$lte` | A number in that range, or a text value of a `verbatim:sortable` key. A boolean raises `SEARCH_INVALID_FILTER`. |
| `$in` and `{ key: [values] }` | Any of the values. On a list key, a list that holds any of them. An empty list matches nothing. |
| `$nin` | Every vector except those that `$in` matches, including a vector that lacks the key. |
| `$all` | A list that holds every value. An empty list matches nothing. |
| `$exists` | A vector that holds the key, or with `false`, one that lacks it. A key set to `null` counts as missing. |
| `$regex` | A `verbatim` value that the expression matches anywhere, in [Narsil's syntax](filters-facets-and-pagination.md#pattern-tests). The `i` flag ignores case. Narsil always matches code points and lets `.` match a line break, so the `s` and `u` flags change nothing, and any other flag raises `SEARCH_INVALID_FILTER`. |
| `$not` | Every vector that the condition inside it leaves out. |
| `$and`, `$or`, `$nor` | Every condition, any condition, or no condition in a list of at least one. |

Declare a text key as `verbatim`, because Narsil compares whole text values through the pattern index that a `verbatim` key keeps, and it refuses `$eq` and `$regex` on a `string` key. A `Date` becomes its ISO 8601 text, so declare a date key as `verbatim:sortable` and compare it with dates or ISO text. Narsil has no `$elemMatch`, so a filter that uses it raises `SEARCH_INVALID_FILTER`. An empty filter, `{}`, matches every vector in `query`.

## Update and delete

`updateVector` replaces the vector, the metadata, or both, of one vector by `id` or of every vector that a non-empty `filter` matches. New metadata replaces the stored metadata whole, and an id that the index lacks changes nothing. The store undoes a refused update in the same way as a refused `upsert`.

<!-- example setup
import { NarsilVector } from '@delali/narsil-mastra'
declare const store: NarsilVector
-->
```ts
await store.updateVector({
  indexName: 'handbook',
  filter: { source: 'leave-policy.md' },
  update: { metadata: { source: 'leave-policy.md', archived: true } },
})
await store.deleteVectors({ indexName: 'handbook', filter: { source: 'old-handbook.md' } })
await store.deleteVector({ indexName: 'handbook', id: 'leave-policy#2' })
```

`deleteVector` removes one vector, and `deleteVectors` removes a list of ids or every vector that a non-empty filter matches. Removing an id that the index lacks does nothing. A filter update reads at most 10,000 matching vectors in one call, and more matches raise `CONFIG_INVALID`, while a filter delete removes every match in pages of 1,000. `updateVector`, `deleteVectors`, and the `deleteFilter` of `upsert` raise `SEARCH_INVALID_FILTER` for a filter that matches every vector whatever the vectors hold, such as `{ $and: [{}] }`, `{ $not: { $not: {} } }`, or `{ category: { $nin: [] } }`, so a mistake can't empty the index. A filter that matches nothing, such as `{ category: { $in: [] } }`, changes nothing.

## Agent memory

Mastra's semantic recall writes each message's embedding to the store with `thread_id` and `resource_id` in its metadata, and it filters by one of those keys when it recalls earlier messages. Because the store declares both keys on every index that it creates, recall works on the indexes that memory creates without any setting.

<!-- example setup
import type { Narsil } from '@delali/narsil'
declare const narsil: Narsil
-->
```ts
import { NarsilVector } from '@delali/narsil-mastra'
import { Agent } from '@mastra/core/agent'
import { Memory } from '@mastra/memory'

export const assistant = new Agent({
  id: 'assistant',
  name: 'Assistant',
  instructions: 'Answer from what the customer told you in earlier conversations.',
  model: 'openai/gpt-5-mini',
  memory: new Memory({
    vector: new NarsilVector({ id: 'memory', narsil }),
    embedder: 'openai/text-embedding-3-small',
    options: { semanticRecall: { topK: 3, messageRange: 2, scope: 'resource' } },
  }),
})
```

Mastra's memory skips recall without an error when a query fails, so before you point memory at an index that the store did not create, check that the index declares those two keys. `getStats` on the index lists them under `metadata` in the schema.

## Errors

Every method raises a `MastraError` in the `MASTRA_VECTOR` domain. When Narsil refuses the call, the error's id ends in Narsil's code, such as `MASTRA_VECTOR_NARSIL_QUERY_SEARCH_INVALID_FIELD`, and its `cause` is the `NarsilError`, whose `code` and `details` describe the refusal. The category is `USER` for a refusal that the call caused, such as a bad vector, filter, or setting, and `THIRD_PARTY` for a failure in the engine or on the way to the server.

| Code | Cause |
| --- | --- |
| `INDEX_NOT_FOUND` | The index doesn't exist. The store never creates an index on a write. |
| `VECTOR_DIMENSION_MISMATCH` | A vector's length differs from the index's dimension. |
| `DOC_VALIDATION_FAILED` | A vector holds a value that is not a finite number, the metadata is not a plain object, or an id is empty or repeated. |
| `CONFIG_INVALID` | A call carries more than 10,000 vectors, a setting has the wrong type, or the index was not created by a vector store. |
| `SEARCH_INVALID_FIELD` | A filter tests a key that the index doesn't declare. |
| `SEARCH_INVALID_FILTER` | A filter uses `$elemMatch`, an unsupported regular expression flag, or an operand that its operator can't compare, or a filter that updates or deletes vectors matches every vector by its structure alone. |
| `SEARCH_RESULT_WINDOW_EXCEEDED` | `topK` is above 10,000 on an engine. |
| `INVALID_REQUEST` | `topK` is above the server's result window. |
| `PAYLOAD_TOO_LARGE` | A request passed the server's body limit, so set `maxRequestBytes` at or below that limit. |

[Errors](errors.md) lists every code that Narsil raises.
