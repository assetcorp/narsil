# Mastra and LangChain.js vector stores

Use a vector store package when the app builds its agent or chain with Mastra or LangChain.js, because the framework then writes and reads the vectors through the store, so the app can go on using the framework's memory, retrievers, and tools. Use `@delali/narsil` directly when the app calls Narsil itself, when it needs keyword or hybrid search, or when it lets the engine embed text through an embedding adapter, because both stores search by vector alone.

| The app uses | Package | Class |
| --- | --- | --- |
| Mastra, for an agent's memory or a retrieval tool | `@delali/narsil-mastra`, which works beside `@delali/narsil` and `@mastra/core` | `NarsilVector`, a `MastraVector` |
| LangChain.js, for a retriever, a chain, or an agent | `@delali/narsil-langchain`, which works beside `@delali/narsil` and `@langchain/core` | `NarsilVectorStore`, a `VectorStore` |

Both stores take an engine from `createNarsil()` or a client from `createNarsilClient()` as `narsil`, so the same code can store its vectors in the app's process or on a server.

## Mastra

<!-- example setup
import type { Narsil } from '@delali/narsil'
declare const narsil: Narsil
-->
```ts
import { NarsilVector } from '@delali/narsil-mastra'
import { Memory } from '@mastra/memory'

const vector = new NarsilVector({ id: 'knowledge', narsil, metadataSchema: { source: 'verbatim' } })
const memory = new Memory({ vector, embedder: 'openai/text-embedding-3-small' })
```

- Every index that the store creates declares `thread_id` and `resource_id`, which Mastra's semantic recall filters by, so Mastra's memory works with no extra setting.
- A filter can test only the metadata keys that the index declares. Declare them in the store's `metadataSchema` or in `createIndex({ metadataSchema, metadataIndexes })` before the first write, and declare a text key as `verbatim`.
- Filters take every operator of Mastra's filter syntax except `$elemMatch`, which raises `SEARCH_INVALID_FILTER`.
- Each method raises a `MastraError` whose `cause` is the `NarsilError`.

## LangChain.js

<!-- example setup
import type { Narsil } from '@delali/narsil'
import type { EmbeddingsInterface } from '@langchain/core/embeddings'
declare const narsil: Narsil
declare const embeddings: EmbeddingsInterface
{example}
-->
```ts
import { NarsilVectorStore } from '@delali/narsil-langchain'

const store = new NarsilVectorStore(embeddings, {
  narsil,
  indexName: 'handbook',
  metadataSchema: { source: 'verbatim' },
})
const retriever = store.asRetriever({ k: 4, filter: { fields: { source: { eq: 'leave-policy.md' } } } })
```

- The first write creates the index with the first vector's length as its dimension and with the declared metadata keys. Add a key later only by rebuilding the index.
- A filter takes Narsil's filter form, `{ fields, and, or, not }`, with metadata keys as the field names.
- Each method raises a `NarsilError`.

## Both stores

- One call writes at most 10,000 vectors, and a larger call raises `CONFIG_INVALID` before the store embeds or writes anything. Split a corpus into calls of 10,000 or fewer.
- When Narsil refuses part of a write, the store undoes the rest, so the index holds what it held before the call.
- A higher score means a closer vector under every metric. Under `euclidean`, the score is `1 / (1 + distance)`.
- The guides at `docs/mastra.md` and `docs/langchain.md` in the Narsil repository list every setting and error.
