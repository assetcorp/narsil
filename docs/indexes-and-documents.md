# Indexes and documents

An index holds documents under a schema that fixes the type of every field. This guide covers creating one, writing documents into it, and changing them one at a time or in batches.

## Indexes

`createIndex(name, config)` creates an index from a schema. Each field of the schema has one of the types `string`, `verbatim`, `number`, `boolean`, `enum`, `geopoint`, or `vector[N]`, or one of the list types `string[]`, `verbatim[]`, `number[]`, `boolean[]`, or `enum[]`. A developer can nest objects up to 4 levels deep in a schema. Narsil validates every document against the schema as it inserts the document. A `number`, `number[]`, or vector field holds finite numbers alone, so the engine raises `DOC_VALIDATION_FAILED` for `Infinity`, which a JSON parser produces from a number such as `1e400`, and for `NaN`.

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
await narsil.createIndex('articles', {
  schema: {
    title: 'string:sortable',
    body: 'string',
    slug: 'verbatim',
    author: {
      name: 'string',
      verified: 'boolean',
    },
    publishedYear: 'number',
  },
  language: 'english',
  required: ['title'],
})
```

### Text fields

The engine splits a `string` value into words, so it can find the document by any word in the value. It stores a `verbatim` value exactly as written, as one piece of text. Because the engine keeps that value whole, it leaves a `verbatim` field out of keyword search, although it can test the whole value in a filter. Every `verbatim` field is a pattern field, so the engine can also test it with [`contains` and `caseFold`](filters-facets-and-pagination.md#pattern-tests) in a filter. Declare a file path, a URL, an order code, or a log line as `verbatim`.

Add any of three options to a `string` or `string[]` type, each after a colon and in any order:

| Option | Effect |
| --- | --- |
| `sortable` | The engine can sort by the field. On a single `string` field, it can also [test a text range](filters-facets-and-pagination.md#text-ranges). |
| `pattern` | The engine keeps a pattern index for the field, so it can test the whole value of the field with `eq`, `ne`, `in`, `nin`, `startsWith`, and `endsWith` in a filter, and part of it with [`contains` and `caseFold`](filters-facets-and-pagination.md#pattern-tests). Without this option, the engine [refuses those tests](filters-facets-and-pagination.md#indexes-behind-each-test) on a `string` or `string[]` field. It raises `DOC_VALIDATION_FAILED` for a value in the field that is longer than the [pattern value limit](#pattern-value-limit). |
| `partial` | For a query with `partialWords: true`, the engine also [matches each query word inside the longer words](full-text-search.md#matching-inside-words) of the field. It raises `CONFIG_INVALID` for the option in an index whose `surfaceForms` setting is off. |

Add `sortable` alone to a `verbatim` or `verbatim[]` type. The engine stores the options in the order `sortable`, `pattern`, `partial`, whatever their order in the type name, so `getStats` returns `string:sortable:partial` for a field declared as `string:partial:sortable`. It raises `SCHEMA_INVALID_TYPE` for an unknown type, for an option outside the list for its type, such as `number:sortable` or `verbatim:pattern`, and for an option written twice. It applies the same check whenever it loads a schema, as it reopens an index from disk, restores a snapshot, or receives a schema from the cluster. For that reason, an engine raises the same error for an index with a type from a newer version, so that it serves an index only with all of its fields.

To sort by a text field, the engine keeps up to the first 512 code points of every document's value in memory, against 8 bytes per document for a number field. It therefore sorts by a `string`, `verbatim`, `string[]`, or `verbatim[]` field only where the field's type includes `sortable`, while it raises `SEARCH_INVALID_FIELD` for a sort on any other field of those types. Declare a sorted `string[]` field as `string[]:sortable` for that reason. The engine fixes the schema once the index exists, so decide which text fields a caller sorts on before creating the index.

A pattern index takes memory in proportion to the text of its field. On the `text` field of the 100,000 articles that the benchmarks take from the [DBpedia entities dataset](https://huggingface.co/datasets/KShivendu/dbpedia-entities-openai-1M), which hold 31.6 MB of text in UTF-8, the pattern index of a frozen segment takes 2.96 times the size of that text. The engine keeps a document in a frozen segment once it loads the document from disk or restores it from a snapshot, and also once it freezes the document while worker copies serve the index. Every other document stays in the growing part of its partition, where the pattern index takes about 5.6 times the size of the text. That figure is the difference in heap between two engines that hold the same articles with and without `pattern` on the field, while neither engine has worker copies.

### Pattern value limit

The engine raises `DOC_VALIDATION_FAILED` for a document whose value in a `verbatim` field, or in a field whose type includes `pattern`, is longer than the index's `patternValueLimit` in code points. It tests each element of a list separately. Set `patternValueLimit` to a whole number from 1 to 65,536, or leave it unset for a limit of 8,192 code points. For any other value, `createIndex` throws `CONFIG_INVALID`. Where a developer sets a limit, the engine writes it into the index metadata and into each snapshot, so that it can apply the same limit after it reopens or restores the index.

### Limits

The engine applies these limits when you create an index or write a document:

| Limit | Value | Error |
| --- | --- | --- |
| The size of one document as MessagePack, vector values included | 16,777,216 bytes (16 MiB) | `DOC_VALIDATION_FAILED` |
| The dimensions of a vector field in a new index | 4,096 | `SCHEMA_INVALID_VECTOR_DIMENSION` |
| The `string` and `string[]` fields in one schema | 65,536 | `SCHEMA_INVALID_TYPE` |
| `vectorPromotion.hnswConfig.m` | A whole number from 2 to 512 | `CONFIG_INVALID` |
| The length of a document ID | From 1 to 512 UTF-16 code units, which is the `length` of a JavaScript string | `DOC_VALIDATION_FAILED` |
| The size of a new index's configuration as MessagePack, stop word lists and field names included | 16,777,216 bytes (16 MiB) | `CONFIG_INVALID` |
| The vectors in one vector field, deleted ones included, until the engine rebuilds the field | 16,777,216 on Node.js, Bun, and Deno, which includes the HTTP server; 1,048,576 in React Native on a 64-bit device; in a browser, 1,048,576 while `hnswConfig.m` is 16 or less, and fewer as `m` grows, as [Vector limits in a browser](#vector-limits-in-a-browser) shows; in a 32-bit Android app, 262,144 while `hnswConfig.m` is 16 or less, and fewer as `m` grows, as [Vector limits in a 32-bit Android app](#vector-limits-in-a-32-bit-android-app) shows | `PARTITION_CAPACITY_EXCEEDED` |
| The UTF-8 bytes of the document IDs in one vector field | 1,073,741,824 (1 GiB) on Node.js, Bun, and Deno; 67,108,864 (64 MiB) in React Native on a 64-bit device and in a browser; 16,777,216 (16 MiB) in a 32-bit Android app | `PARTITION_CAPACITY_EXCEEDED` |

The engine applies the first two limits and the configuration limit only to new indexes and new writes, so an index that you saved with release 0.3 keeps every larger document, every vector field of up to 65,535 dimensions, and a configuration of any size, which a single engine and a cluster can both search. When an import creates an index from an export of such an index, it applies the limits of a new index, so it refuses a larger configuration or a wider vector field. Every import refuses a document above 16 MiB, because it writes each document as a new write. See [Indexes from an earlier release](persistence-and-durability.md#indexes-from-an-earlier-release).

The engine applies the two vector field limits to every write and to every restore, so `restore` refuses a snapshot whose field holds more vectors or longer IDs than the platform allows.

#### Vector limits in a browser

A browser reserves address space for each vector field before the field holds anything, sized for the most vectors that the field can hold, and WebKit takes every reservation from one budget, which is 16 GB on iOS. The graph takes most of that reservation, and its share grows with `m`, because each vector keeps room for `2m` neighbours on the base layer and `m` on the layers above it. In a browser, the engine caps each field at the most vectors whose reservation fits in what a field with an `m` of 16 reserves for 1,048,576 vectors, which is 279,973,936 bytes before the document IDs:

| `hnswConfig.m` | Vectors in one field |
| --- | --- |
| 16 or less | 1,048,576 |
| 32 | 609,959 |
| 64 | 332,114 |
| 128 | 173,788 |
| 256 | 88,965 |
| 512 | 45,019 |

The vectors themselves take memory as you write them, on top of that reservation.

#### Vector limits in a 32-bit Android app

An Android app that loads the `armeabi-v7a` library can address 4 GiB at most, and the app's code and data take part of that space. The engine reserves address space for each vector field from what remains. At the 64-bit limit of 1,048,576 vectors, the base layer of a field with an `m` of 512 takes 4,303,355,904 bytes in one reservation, which is more than the whole app can address.

In a 32-bit app, the engine therefore reserves no more for any field than it reserves for 262,144 vectors at an `m` of 16, which is 69,993,520 bytes before the document IDs. Since the engine stores more links for each vector as `m` grows, fewer vectors fit in that space:

| `hnswConfig.m` | Vectors in one field |
| --- | --- |
| 16 or less | 262,144 |
| 32 | 152,489 |
| 64 | 83,028 |
| 128 | 43,447 |
| 256 | 22,241 |
| 512 | 11,254 |

The engine reserves separate address space for the vectors themselves. Once a field holds its first vector, the engine reserves a block of up to 16 MiB for the field's vectors. For a field wider than 64,524 dimensions, the engine reserves a block of up to 16.25 MiB, and only an index from release 0.3 can hold a field that wide. In a quantised field, the engine reserves a second block of up to 16 MiB for the codes of those vectors. When a block is full, the engine reserves another block of the same size.

### IndexConfig

| Field | Type | Description |
| --- | --- | --- |
| `schema` | `SchemaDefinition` | Declares the fields and their types. This field is required. |
| `language` | `string` | Selects the language module for tokenization and stemming. The default is `english`. |
| `partitions` | `PartitionConfig` | Sets `maxDocsPerPartition`, `maxPartitions`, and the `watermark` fraction that fires an early capacity warning. See [Partitions and rebalancing](partitions-and-workers.md#partitions-and-rebalancing). |
| `defaultScoring` | `'local' \| 'dfs' \| 'broadcast'` | Sets the scoring mode used when a query does not pass one. See [Scoring modes](full-text-search.md#scoring-modes). |
| `bm25` | `BM25Params` | Sets the BM25 `k1` and `b` parameters for the index and for each text field in `fields`. You can replace the setting later with `updateBM25`. See [BM25 parameters](full-text-search.md#bm25-parameters). |
| `stopWords` | `StopWordOverride \| string` | Replaces or transforms the language module's stop word set, inline or by the name of a set registered with `registerStopWords`. See [Named tokenizers and stop words](language-support.md#named-tokenizers-and-stop-words). |
| `tokenizer` | `CustomTokenizer \| string` | Replaces the built-in tokenizer with a `tokenize(text)` implementation that you supply, inline or by the name of a tokenizer registered with `registerTokenizer`. See [Named tokenizers and stop words](language-support.md#named-tokenizers-and-stop-words). |
| `trackPositions` | `boolean` | Stores token positions in each posting, which [phrase search](full-text-search.md#phrase-search) compares. The default is `true`. With `false`, the engine stores less and refuses a phrase with `SEARCH_INVALID_PHRASE`, while highlighting works either way. |
| `surfaceForms` | `boolean` | Records the original spellings of stemmed words for suggestions and prefix completions. The default is `true`. See [Suggestions](full-text-search.md#suggestions). |
| `returnVectors` | `boolean` | With `true`, every read returns the vector fields of each document unless the read sets `vectors: false` in its `document` projection. The default is `false`, under which a read leaves them out unless it asks for them. For a value other than `true` or `false`, `createIndex` throws `CONFIG_INVALID`. See [Choosing what comes back](full-text-search.md#choosing-what-comes-back). |
| `vectorPromotion` | `VectorIndexConfig` | Tunes the HNSW promotion threshold, graph parameters, and quantization. See [Vector search](vector-search.md#vector-search). |
| `strict` | `boolean` | The engine rejects a document with a field that the schema does not declare, and throws `SEARCH_INVALID_FIELD` for a filter, sort, facet, or group on such a field. |
| `embedding` | `EmbeddingFieldConfig` | Maps text fields to vector fields for auto-embedding. See [Embedding adapters](embedding-adapters.md#embedding-adapters). |
| `required` | `string[]` | Lists the fields that every document must hold. An insert or an update of a document that lacks one fails with `DOC_MISSING_REQUIRED_FIELD`, alone and in a batch. |
| `patternValueLimit` | `number` | The engine raises `DOC_VALIDATION_FAILED` for a value longer than this many code points in a `verbatim` field or in a field whose type includes `pattern`. Set a whole number from 1 to 65,536, or leave it unset for 8,192. See [Pattern value limit](#pattern-value-limit). |

### Index management

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
const indexes = narsil.listIndexes()
// [{ name: 'articles', documentCount: 1204, partitionCount: 1, language: 'english', state: 'open', reopenCount: 0 }]

const stats = narsil.getStats('articles')
// { documentCount, partitionCount, estimatedMemoryBytes, language, schema }

await narsil.clear('articles')

await narsil.dropIndex('articles')
```

`clear` removes every document but keeps the index and its schema. `dropIndex` removes the index entirely, including its persisted data. Call `shutdown()` once you have finished with the engine. The call stops the workers and flushes the durability state, after which the engine throws `INSTANCE_SHUT_DOWN` for every later call.

With durability configured, `close(indexName)` releases an index's memory and keeps its files on disk, and `open(indexName)` reopens the index. This is how one engine can hold more indexes than fit in memory. Read each entry's `state` and `reopenCount` to see whether the engine has the index in memory and how many times it has reopened it. For a closed index, the engine reports the `documentCount` from its last checkpoint. See [Index lifecycle](persistence-and-durability.md#index-lifecycle).

## Documents

### Insert

`insert(indexName, document, docId?, options?)` takes the document id from the `docId` argument, or else from a string `id` field on the document itself. Where neither holds an id, Narsil generates a UUID v7. In every case, the method returns the id that it stored the document under. Where the call passes a `docId` and the document holds a different `id`, `insert` throws `DOC_VALIDATION_FAILED`, because the document would then contradict the id that the engine stores it under. `update` throws the same error for the same reason. For that reason too, the `id` field inside a document must hold a non-empty string, so the engine raises `DOC_VALIDATION_FAILED` for an `id` that holds a number, an empty string, or `null`.

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
const generatedId = await narsil.insert('products', { title: 'Trackball Mouse' })

const explicitId = await narsil.insert('products', { title: 'Split Keyboard' }, 'kb-042')

await narsil.insert('products', { id: 'kb-043', title: 'Tenkeyless Keyboard' })
```

Inserting an id that already exists fails with `DOC_ALREADY_EXISTS`, and `update` fails with `DOC_NOT_FOUND` where the id is missing, so an upsert would have to check `has()` first and pick the call that fits. The HTTP server's PUT endpoint packages that check as one request.

The engine stores text as UTF-8, so it raises `DOC_VALIDATION_FAILED` for a document that holds half of a character in a value, in a field name, or in its id. JavaScript holds a character such as an emoji as two halves, so an app that cuts `'Great service 😀'` one place short keeps only the first half of the emoji. UTF-8 encodes whole characters alone, so the engine has no form in which it can store that half. The error names the field, so that you can find where the app cuts the text. The engine raises `SEARCH_INVALID_FILTER` for a filter whose text holds half of a character, because no stored value can match it.

### Read

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
const doc = await narsil.get('products', 'kb-042')
// the document, or undefined when the id is unknown

const docs = await narsil.getMultiple('products', ['kb-042', 'kb-043'])
// Map<string, AnyDocument> holding only the ids that exist

const exists = await narsil.has('products', 'kb-042')

const count = await narsil.countDocuments('products')
```

`get` and `getMultiple` leave out the vector fields of each document, as a search does. Pass a `document` projection to ask for them, or to read part of a document:

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
const withVectors = await narsil.get('products', 'kb-042', { document: { vectors: true } })

const titles = await narsil.getMultiple('products', ['kb-042', 'kb-043'], { document: { include: ['title'] } })
```

Read a document with `vectors: true` before you change it and pass it back to `update`. `update` replaces the whole document, so a copy that you read without its vectors will store none.

### List

`listDocuments` reads the stored documents in document-id order without searching, which is how you page through a whole index. Leave the cursor out for the first page, pass back the cursor each page carries, and stop when it comes back null.

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
let cursor: string | undefined

do {
  const page = await narsil.listDocuments('products', { limit: 100, cursor })
  for (const entry of page.documents) {
    console.log(entry.id, entry.document)
  }
  cursor = page.cursor ?? undefined
} while (cursor !== undefined)
```

A document that stays in the index for the whole listing comes back exactly once. The engine skips a document you remove part-way through, and it returns one you insert part-way through as soon as that document's id sorts above the cursor.

The cursor holds no engine state, so it stays valid after a restart, a snapshot restore, and a rebalance. Reaching the last page of a large index costs what reaching the first page costs.

The engine compares ids by their Unicode code points, so `'10'` sorts ahead of `'9'`. Every machine and every Narsil implementation produces the same order.

`filters` narrows the listing to the documents your filter accepts, and `total` then counts those documents. `document` takes the same projection [`query`](full-text-search.md#choosing-what-comes-back) takes, so a listing leaves out vector fields unless it asks for them. Pass it to drop the fields that a page has no use for, because the engine copies each field that the projection keeps out of the store for every listed document.

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
const page = await narsil.listDocuments('products', {
  limit: 100,
  filters: { fields: { price: { lte: 50 } } },
  document: { include: ['title', 'price'] },
})
```

`sort` orders the listing by field value rather than by id. Name each field with its direction, either as an object or as a list of `{ field, direction }` entries. The engine applies the fields in the order they are listed, and it breaks a tie on document id, so a full walk still returns every document exactly once. The engine sorts by at most eight fields, because the cursor carries one value for each of them.

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
const page = await narsil.listDocuments('products', {
  limit: 100,
  sort: { price: 'desc', title: 'asc' },
})
```

The engine reads every document the listing covers to build a sorted page, so a sorted listing usually costs more than the default order on a large index. It holds one page of documents while it selects, so the memory it needs is set by the page size rather than by the size of the index.

The engine ties each cursor to the sort and the filters that produced it. Sending a cursor back under a different `sort` or different `filters` throws `SEARCH_INVALID_CURSOR`, and so does a cursor the engine never issued.

### Update and remove

`update` replaces the whole document under an id. Internally it removes the old document and inserts the new one, with a fast path when the change touches nothing the index depends on.

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
await narsil.update('products', 'kb-042', { title: 'Split Ergonomic Keyboard' })

await narsil.remove('products', 'kb-042')
```

Both methods throw `DOC_NOT_FOUND` for an unknown id.

### Writes and worker copies

Once an index holds worker copies, a write returns as soon as the main copy holds it, and the copies apply it afterwards, so a query that a copy answers can come back without a write that returned before it. Pass `wait: true` in the options of `insert`, `update`, `remove`, or a batch call to make that write return only once every copy has applied it, or call `waitForWrites(indexName)` after a run of writes.

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
await narsil.insert('products', { id: 'kb-044', title: 'Compact Keyboard' }, undefined, { wait: true })

await narsil.removeBatch('products', ['p1', 'p2'])
await narsil.waitForWrites('products')
```

See [Writes and the copies](partitions-and-workers.md#writes-and-the-copies) for the rule and for how the HTTP server carries the option.

## Batch operations

`insertBatch`, `updateBatch`, and `removeBatch` process many documents in one call and return partial results. One bad document never aborts the batch, because the engine records every failure with its id and error, and applies every success.

<!-- example setup
import { createNarsil } from '@delali/narsil'
const narsil = await createNarsil()
-->
```ts
const result = await narsil.insertBatch('products', [
  { id: 'p1', title: 'USB-C Hub', price: 49 },
  { id: 'p2', title: 'Laptop Stand', price: 89 },
  { id: 'p3', title: 'Broken Doc', price: 'not-a-number' },
])

// result.succeeded => ['p1', 'p2']
// result.failed => [{ docId: 'p3', error: NarsilError(DOC_VALIDATION_FAILED) }]

await narsil.updateBatch('products', [
  { docId: 'p1', document: { title: 'USB-C Hub, 8 ports', price: 59 } },
])

await narsil.removeBatch('products', ['p1', 'p2'])
```

Batch inserts resolve ids from each document's `id` field and generate UUID v7 ids for the rest. The engine processes a large batch in chunks and yields the event loop between them, so searches keep answering during a bulk load. On an index the worker pool already holds, a batch of 64 documents or more is analysed once and sent to the copies as a segment; see [How a batch reaches the worker copies](partitions-and-workers.md#how-a-batch-reaches-the-worker-copies).
