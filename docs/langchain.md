# LangChain.js

`@delali/narsil-langchain` gives a LangChain.js app a vector store that keeps its documents and their embeddings in a Narsil index. `NarsilVectorStore` implements LangChain's `VectorStore` class, so it adds documents, finds the nearest documents under a metadata filter, removes documents, and serves a retriever to any chain or agent. This guide covers the store's settings, how it lays out the index, its filters, its write limits, and the errors that it raises.

```bash skip
pnpm add @delali/narsil-langchain @delali/narsil @langchain/core
```

The store accepts `@langchain/core` from 1.0.0 up to the next major version.

## Create the store

Pass the embeddings model and the settings. The `narsil` setting takes an engine from `createNarsil()` to keep the index in the app's process, or a client from `createNarsilClient()` to keep it on a [Narsil server](http-server.md). The constructor builds no connection and reads nothing.

<!-- example setup
import type { EmbeddingsInterface } from '@langchain/core/embeddings'
declare const embeddings: EmbeddingsInterface
{example}
-->
```ts
import { createNarsil } from '@delali/narsil'
import { NarsilVectorStore } from '@delali/narsil-langchain'

const store = new NarsilVectorStore(embeddings, {
  narsil: await createNarsil(),
  indexName: 'handbook',
  metric: 'cosine',
  metadataSchema: { source: 'verbatim', page: 'number', tags: 'verbatim[]' },
})
```

| Setting | What it does |
| --- | --- |
| `narsil` | The store keeps its index in this engine or on the server behind this client. Any other value raises `CONFIG_INVALID`. |
| `indexName` | The store reads and writes the index of this name. The name has to start with a letter or a digit and hold only letters, digits, dots, underscores, and hyphens. |
| `metric` | A new index compares vectors by `cosine`, `euclidean`, or `dotproduct`, and `cosine` unless you say otherwise. An existing index keeps the metric that it was created with. |
| `metadataSchema` | A new index declares these metadata keys, so that a filter can test them. |
| `maxRequestBytes` | The store splits each write, delete, and read of stored documents into requests of at most this many bytes of JSON. It defaults to 4 MiB, and a value below 64 KiB raises `CONFIG_INVALID`. Lower it when a server sets its body limit below 4 MiB. |

`NarsilVectorStore.fromTexts` and `NarsilVectorStore.fromDocuments` build a store and write the documents in one call. `NarsilVectorStore.fromExistingIndex` builds a store over an index that exists, and it raises `INDEX_NOT_FOUND` when the index is missing, so a mistyped name fails at start-up.

## How the store lays out the index

The first write creates the index when it doesn't exist, with the length of the first vector as the dimension, which can be any whole number from 1 to 4,096. The index holds one Narsil document for each LangChain document. The store keeps the text in a field called `content`, the metadata object in a field called `metadata`, and the vector in a field named after the metric, such as `vector_cosine`, so that a later store can read the metric back from the schema.

Each key in `metadataSchema` takes one of Narsil's [field types](indexes-and-documents.md#indexes), and the store keeps every other metadata key as written without declaring it. Declare a text key as `verbatim`, because Narsil compares whole text values through the pattern index that a `verbatim` key keeps. A key that you add to `metadataSchema` later reaches only an index that the store creates after that change, so drop and rebuild an index to filter on a new key.

## Add documents

`addDocuments` embeds the documents' text and writes up to 10,000 documents in one call. Each document takes its `id`, then the id at its position in `options.ids`, and then a generated UUID. A document whose id the index holds already replaces the stored document whole. `addVectors` writes documents with vectors that you computed already.

<!-- example setup
import type { NarsilVectorStore } from '@delali/narsil-langchain'
declare const store: NarsilVectorStore
{example}
-->
```ts
import { Document } from '@langchain/core/documents'

const ids = await store.addDocuments([
  new Document({
    id: 'leave-policy#1',
    pageContent: 'Each employee takes 25 days of leave a year.',
    metadata: { source: 'leave-policy.md', page: 1, tags: ['leave', 'policy'] },
  }),
  new Document({
    id: 'leave-policy#2',
    pageContent: 'Unused leave carries over until the end of March.',
    metadata: { source: 'leave-policy.md', page: 2, tags: ['leave'] },
  }),
])
```

The store counts the documents before it embeds any of them, so a call with more than 10,000 documents raises `CONFIG_INVALID` without spending an embedding. It checks every vector and every document before it writes anything. A vector of the wrong length raises `VECTOR_DIMENSION_MISMATCH`, while a vector that holds `NaN` or `Infinity`, text that is not a string, metadata that is not a plain object, and a duplicate id each raise `DOC_VALIDATION_FAILED`. The store writes metadata as plain JSON, so it stores a `Date` as its ISO 8601 text and drops a key set to `undefined`. It raises `DOC_VALIDATION_FAILED` for any other value that JSON can't hold as written, such as a `Map`, a class instance, a `BigInt`, `NaN`, or an object that refers to itself, so an engine and a server store the same metadata.

Narsil can refuse a document that passes those checks, such as a declared `number` key that holds text. The store then undoes the rest of the call: it removes the documents that it added and restores the documents that it replaced, so the index holds what it held before the call. The error gives the first refused id and carries Narsil's code. If an undo step fails as well, the error lists up to 100 ids that can hold the new values, together with their count.

When the index is missing, the store checks every vector, id, and metadata value that it can before it creates the index, so a wrong vector length or a metadata value that JSON can't hold stops the write before the index exists. Narsil checks the rest during the write, such as a declared `number` key that holds text, and the index that the refused write created stays behind, empty. The store never drops an index. A later write to an empty index raises an error when the index's vector length or declared metadata keys differ from the store's settings, or when its metric differs from a `metric` that the store sets. The error gives the index and the field, and it asks you to drop the index with `dropIndex` on the engine or the client before you write again, provided that no other store writes to that index.

One store sends its writes one call at a time, so two calls on the same ids end with the values of the later call. Separate stores, and separate processes, write without that ordering. Before it undoes a refused write, the store reads each document back, and it leaves alone any document that another store has written since. Because Narsil has no conditional write, a write that arrives between that read and the undo can still lose to it, so give each process a separate set of ids where you can. The store undoes a refused write from the process that sent it, so a crash during a write can leave part of that write in the index.

## Search

`similaritySearch` and `similaritySearchWithScore` embed the query and return the `k` nearest documents, best match first. `similaritySearchVectorWithScore` takes a vector that you computed. On an engine, a `k` above 10,000 raises `SEARCH_RESULT_WINDOW_EXCEEDED`. A server raises `INVALID_REQUEST` for a `k` above its `limits.maxResultWindow`, which is 10,000 unless the server sets another value.

<!-- example setup
import type { NarsilVectorStore } from '@delali/narsil-langchain'
declare const store: NarsilVectorStore
{example}
-->
```ts
const results = await store.similaritySearchWithScore('How many days of leave do I get?', 4, {
  fields: { source: { eq: 'leave-policy.md' }, page: { lte: 3 } },
})
for (const [document, score] of results) console.log(document.id, score.toFixed(3), document.pageContent)
```

A higher score always means a closer document. Under `cosine`, the score is the cosine similarity, from -1 to 1. Under `dotproduct`, it is the inner product. Under `euclidean`, it is `1 / (1 + distance)`, which is 1 for an identical vector and falls towards 0 with distance. Narsil compares the query with every vector until an index holds 1,024 vectors. From then on, it searches an HNSW graph, which can miss a few of the true nearest documents, as [Vector search](vector-search.md) describes.

`maxMarginalRelevanceSearch` fetches the `fetchK` nearest documents, 20 unless you say otherwise, and picks `k` of them that match the query while differing from each other. `lambda` sets the balance, from 0 for the most varied set to 1 for the closest set, and 0.5 unless you say otherwise.

## Retrievers

`asRetriever` returns a retriever that any chain or agent can call. It takes `k`, a filter, and `searchType: 'mmr'` with `searchKwargs` for maximal marginal relevance.

<!-- example setup
import type { NarsilVectorStore } from '@delali/narsil-langchain'
declare const store: NarsilVectorStore
{example}
-->
```ts
import { ChatPromptTemplate } from '@langchain/core/prompts'
import { RunnablePassthrough, RunnableSequence } from '@langchain/core/runnables'

const retriever = store.asRetriever({ k: 4, filter: { fields: { source: { eq: 'leave-policy.md' } } } })

const prompt = ChatPromptTemplate.fromTemplate('Answer from these passages:\n{context}\n\nQuestion: {question}')
const promptWithContext = RunnableSequence.from([
  {
    context: retriever.pipe(passages => passages.map(passage => passage.pageContent).join('\n')),
    question: new RunnablePassthrough(),
  },
  prompt,
])
console.log(await promptWithContext.invoke('When does unused leave expire?'))
```

Pipe the prompt into a chat model to answer the question. `retriever.addDocuments` writes through the store, so the next question can retrieve the new documents.

## Filters

A filter takes Narsil's [filter form](filters-facets-and-pagination.md), with metadata keys as the field names. The store places each key under `metadata` before it sends the filter. Reach a nested key with a dotted path, such as `'author.team'`, after you declare it as a nested object in `metadataSchema`.

<!-- example setup
import type { NarsilVectorStore } from '@delali/narsil-langchain'
declare const store: NarsilVectorStore
{example}
-->
```ts
const leavePassages = await store.similaritySearch('leave carry-over', 5, {
  or: [{ fields: { tags: { containsAll: ['leave'] } } }, { fields: { page: { between: [1, 2] } } }],
  not: { fields: { source: { eq: 'old-handbook.md' } } },
})
```

A filter can test only the keys that the index declares, so a filter on any other key raises `SEARCH_INVALID_FIELD`. A key outside `fields`, `and`, `or`, and `not` raises `SEARCH_INVALID_FILTER`, and so does a metadata key whose test holds no operator with a value, such as `{ source: { eq: undefined } }`, which a lookup of a missing value produces. `ne` and `nin` leave out a document that lacks the key, so wrap an `eq` or an `in` in `not` to keep those documents. An empty filter, `{}`, matches every document in a search.

## Delete documents

`delete` takes either `ids` or `filter`. Removing an id that the index lacks does nothing, and a filter delete removes every match in pages of 1,000. The store raises `SEARCH_INVALID_FILTER` for a delete filter that matches every document whatever the documents hold, such as `{}`, `{ and: [{}] }`, `{ or: [{ fields: { source: { eq: 'wiki' } } }, {}] }`, and `{ not: { not: {} } }`, so a mistake can't empty the index.

<!-- example setup
import type { NarsilVectorStore } from '@delali/narsil-langchain'
declare const store: NarsilVectorStore
{example}
-->
```ts
await store.delete({ ids: ['leave-policy#2'] })
await store.delete({ filter: { fields: { source: { eq: 'old-handbook.md' } } } })
```

## Errors

Every method raises a `NarsilError`, whose `code` and `details` describe the refusal. When Narsil refuses part of a write, the error keeps Narsil's code and adds the refused id.

| Code | Cause |
| --- | --- |
| `INDEX_NOT_FOUND` | A search, a delete, or `fromExistingIndex` asks for an index that doesn't exist. |
| `VECTOR_DIMENSION_MISMATCH` | A vector's length differs from the index's dimension. |
| `DOC_VALIDATION_FAILED` | A vector holds a value that is not a finite number, a document's text is not a string, the metadata is not a plain object, or an id is empty or repeated. |
| `CONFIG_INVALID` | A call carries more than 10,000 documents, a setting has the wrong type, the index was not created by a vector store, or an empty index declares other metadata keys than the store, which a refused first write can leave behind. |
| `SEARCH_INVALID_FIELD` | A filter tests a key that the index doesn't declare. |
| `SEARCH_INVALID_FILTER` | A filter holds an unknown key, a metadata key with no test, or an operand that its test can't compare, or a delete filter matches every document by its structure alone. |
| `SEARCH_RESULT_WINDOW_EXCEEDED` | `k` or `fetchK` is above 10,000 on an engine. |
| `INVALID_REQUEST` | `k` or `fetchK` is above the server's result window. |
| `PAYLOAD_TOO_LARGE` | A request passed the server's body limit, so set `maxRequestBytes` at or below that limit. |

[Errors](errors.md) lists every code that Narsil raises.
