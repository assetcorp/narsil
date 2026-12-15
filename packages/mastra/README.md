# @delali/narsil-mastra

A [Mastra](https://mastra.ai) vector store for the [Narsil](https://github.com/assetcorp/narsil) search engine. `NarsilVector` keeps an agent's embeddings in Narsil, so an agent's memory and its retrieval tools can search them by meaning and filter them by metadata. The store works with an engine inside the agent's process and with a Narsil server that the agent reaches through `@delali/narsil/client`.

## Installation

```bash skip
pnpm add @delali/narsil-mastra @delali/narsil @mastra/core
```

`@delali/narsil` and `@mastra/core` are peer dependencies, so install them alongside this package.
The store accepts any `@mastra/core` release from 1.89.0 up to the next major version.

## Quick start

```typescript run
import { createNarsil } from '@delali/narsil'
import { NarsilVector } from '@delali/narsil-mastra'

const narsil = await createNarsil()
try {
  const store = new NarsilVector({ id: 'help-centre', narsil })
  await store.createIndex({
    indexName: 'articles',
    dimension: 3,
    metadataSchema: { section: 'verbatim' },
  })
  await store.upsert({
    indexName: 'articles',
    ids: ['refunds', 'passwords', 'invoices'],
    vectors: [
      [0.9, 0.1, 0],
      [0.1, 0.9, 0],
      [0.8, 0.2, 0.1],
    ],
    metadata: [
      { section: 'billing', title: 'Ask for a refund' },
      { section: 'account', title: 'Reset your password' },
      { section: 'billing', title: 'Download an invoice' },
    ],
  })

  const results = await store.query({
    indexName: 'articles',
    queryVector: [1, 0, 0],
    topK: 2,
    filter: { section: 'billing' },
  })
  for (const result of results) console.log(result.id, result.metadata?.title)
} finally {
  await narsil.shutdown()
}
```

The program prints `refunds Ask for a refund` and then `invoices Download an invoice`. The filter tests `section`, so the index declares that key in `metadataSchema`, while `title` stays in the stored metadata without a declaration.

## Reaching a Narsil server

Pass a client from `@delali/narsil/client` in place of the engine. Every method behaves the same, and the store splits each large write into requests of at most 4 MiB so that the server accepts them.

```typescript
import { createNarsilClient } from '@delali/narsil/client'
import { NarsilVector } from '@delali/narsil-mastra'

const store = new NarsilVector({
  id: 'help-centre',
  narsil: createNarsilClient({ url: 'http://localhost:9876' }),
})
```

## Agent memory

Give the store to `Memory` from `@mastra/memory` as its `vector`. Mastra's semantic recall embeds each message, writes it to the store, and filters by `thread_id` or `resource_id` when it recalls earlier messages, so every index that the store creates declares those two keys.

<!-- example setup
import type { Narsil } from '@delali/narsil'
declare const narsil: Narsil
-->
```typescript
import { NarsilVector } from '@delali/narsil-mastra'
import { Agent } from '@mastra/core/agent'
import { Memory } from '@mastra/memory'

const memory = new Memory({
  vector: new NarsilVector({ id: 'agent-memory', narsil }),
  embedder: 'openai/text-embedding-3-small',
  options: { semanticRecall: { topK: 3, messageRange: 2, scope: 'resource' } },
})

export const supportAgent = new Agent({
  id: 'support-agent',
  name: 'Support agent',
  instructions: 'Answer from the help centre and from what the customer told you earlier.',
  model: 'openai/gpt-5-mini',
  memory,
})
```

## Filters

`query`, `updateVector`, `deleteVectors`, and the `deleteFilter` of `upsert` take Mastra's filter syntax with the operators `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$all`, `$exists`, `$regex` with the `i`, `s`, and `u` flags, `$not`, `$and`, `$or`, and `$nor`, over nested keys with dotted paths. A filter can test only the metadata keys that the index declares, and a filter on any other key fails with `SEARCH_INVALID_FIELD`. Narsil has no `$elemMatch`, so the store refuses it with `SEARCH_INVALID_FILTER`.

The [Mastra guide](https://github.com/assetcorp/narsil/blob/main/docs/mastra.md) covers the settings, the index layout, the write limits, what each score means, and every error.

## License

Apache-2.0
