# @delali/narsil-langchain

A [LangChain.js](https://js.langchain.com) vector store for the [Narsil](https://github.com/assetcorp/narsil) search engine. `NarsilVectorStore` keeps documents and their embeddings in a Narsil index, so a chain or an agent can search them by meaning, filter them by metadata, and read them through a retriever. The store works with an engine inside the app's process and with a Narsil server that the app reaches through `@delali/narsil/client`.

## Installation

```bash skip
pnpm add @delali/narsil-langchain @delali/narsil @langchain/core
```

`@delali/narsil` and `@langchain/core` are peer dependencies, so install them alongside this package.
The store accepts any `@langchain/core` release from 1.0.0 up to the next major version.

## Quick start

This example writes vectors that it computed already, so the embedding model in `embeddings` embeds nothing. Pass any LangChain.js embeddings class, such as `OpenAIEmbeddings` from `@langchain/openai`.

<!-- example setup
import { FakeEmbeddings } from '@langchain/core/utils/testing'
const embeddings = new FakeEmbeddings()
{example}
-->
```typescript run
import { createNarsil } from '@delali/narsil'
import { NarsilVectorStore } from '@delali/narsil-langchain'
import { Document } from '@langchain/core/documents'

const narsil = await createNarsil()
try {
  const store = new NarsilVectorStore(embeddings, {
    narsil,
    indexName: 'help-centre',
    metadataSchema: { section: 'verbatim' },
  })
  await store.addVectors(
    [
      [0.9, 0.1, 0],
      [0.1, 0.9, 0],
      [0.8, 0.2, 0.1],
    ],
    [
      new Document({ id: 'refunds', pageContent: 'Ask for a refund', metadata: { section: 'billing' } }),
      new Document({ id: 'passwords', pageContent: 'Reset your password', metadata: { section: 'account' } }),
      new Document({ id: 'invoices', pageContent: 'Download an invoice', metadata: { section: 'billing' } }),
    ],
  )

  const results = await store.similaritySearchVectorWithScore([1, 0, 0], 2, {
    fields: { section: { eq: 'billing' } },
  })
  for (const [document, score] of results) console.log(document.id, document.pageContent, score.toFixed(3))
} finally {
  await narsil.shutdown()
}
```

The program prints `refunds Ask for a refund 0.994` and then `invoices Download an invoice 0.963`. The first write creates the index with the length of the first vector as its dimension. The filter tests `section`, so the store declares that key in `metadataSchema`.

## Reaching a Narsil server

Pass a client from `@delali/narsil/client` in place of the engine. Every method behaves the same, and the store splits each large write into requests of at most 4 MiB so that the server accepts them.

<!-- example setup
import type { EmbeddingsInterface } from '@langchain/core/embeddings'
declare const embeddings: EmbeddingsInterface
{example}
-->
```typescript
import { createNarsilClient } from '@delali/narsil/client'
import { NarsilVectorStore } from '@delali/narsil-langchain'

const store = await NarsilVectorStore.fromExistingIndex(embeddings, {
  narsil: createNarsilClient({ url: 'http://localhost:9876' }),
  indexName: 'help-centre',
})
```

`fromExistingIndex` fails with `INDEX_NOT_FOUND` when the index doesn't exist, so a typo in the name surfaces at start-up.

## Retrievers

`asRetriever` returns a retriever that embeds each question and returns the nearest documents, which a chain can join into its prompt.

<!-- example setup
import type { NarsilVectorStore } from '@delali/narsil-langchain'
declare const store: NarsilVectorStore
{example}
-->
```typescript
const retriever = store.asRetriever({
  k: 4,
  filter: { fields: { section: { eq: 'billing' } } },
})
const passages = await retriever.invoke('How do I get my money back?')
console.log(passages.map(passage => passage.pageContent))
```

Pass `searchType: 'mmr'` to pick passages that differ from each other, by maximal marginal relevance over the 20 nearest documents.

## Filters

A filter takes Narsil's filter form, with metadata keys as the field names: `eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `between`, `exists`, `notExists`, list tests such as `containsAll`, and the `and`, `or`, and `not` groups. A filter can test only the metadata keys that the index declares, and a filter on any other key fails with `SEARCH_INVALID_FIELD`.

The [LangChain.js guide](https://github.com/assetcorp/narsil/blob/main/docs/langchain.md) covers the settings, the index layout, the write limits, what each score means, and every error.

## License

Apache-2.0
