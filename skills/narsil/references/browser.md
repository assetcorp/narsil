# Search inside a browser page

Put the engine in a Web Worker that the app creates, so that the page stays responsive while the engine indexes and searches. The page starts the worker:

```ts
const worker = new Worker(new URL('./search-worker.ts', import.meta.url), { type: 'module' })
```

`search-worker.ts` holds the engine and answers each message:

```ts
import { createNarsil, isNarsilError, type Narsil } from '@delali/narsil'
import { createIndexedDBPersistence } from '@delali/narsil/adapters/indexeddb'
import { createBroadcastChannelInvalidation } from '@delali/narsil/invalidation/broadcast-channel'

const CATALOGUE_LOADED = 'products-loaded'

async function openCatalogue(): Promise<Narsil> {
  const narsil = await createNarsil({
    persistence: createIndexedDBPersistence({ dbName: 'shop-search' }),
    invalidation: createBroadcastChannelInvalidation(),
  })
  try {
    const saved = new Set(narsil.listIndexes().map(index => index.name))
    if (!saved.has(CATALOGUE_LOADED)) {
      if (saved.has('products')) await narsil.dropIndex('products')
      await narsil.createIndex('products', { schema: { title: 'string', price: 'number' } })
      const response = await fetch('/products.json')
      if (!response.ok) throw new Error(`The catalogue request failed with status ${response.status}`)
      await narsil.insertBatch('products', await response.json())
      await narsil.checkpoint('products')
      await narsil.createIndex(CATALOGUE_LOADED, { schema: { loadedAt: 'number' } })
    }
    return narsil
  } catch (error) {
    await narsil.shutdown()
    throw error
  }
}

let ready: Promise<Narsil> | undefined

self.onmessage = async (event: MessageEvent<{ id: number; term: string }>) => {
  try {
    ready ??= openCatalogue().catch(error => {
      ready = undefined
      throw error
    })
    const narsil = await ready
    const results = await narsil.query('products', { term: event.data.term, tolerance: 1, limit: 20 })
    self.postMessage({ id: event.data.id, hits: results.hits })
  } catch (error) {
    self.postMessage({ id: event.data.id, code: isNarsilError(error) ? error.code : 'UNEXPECTED' })
  }
}
```

- `createNarsil` recovers every saved index from IndexedDB before it resolves, so on a later visit the worker skips the catalogue request and the load, which lets the search work with no network.
- A shopper can open the shop in several tabs, so the worker passes `createBroadcastChannelInvalidation()`, which keeps every tab consistent over one IndexedDB store and keeps the engine on the snapshot tier. On that tier, the engine saves an index every 5 minutes by default, or after 100,000 writes, so closing the tab sooner discards the load. `narsil.checkpoint(indexName)` saves the index at once, so call it after each load.
- Where only one tab at a time opens the store, leave the invalidation adapter out. The engine then logs every write in IndexedDB before it acknowledges the write, so IndexedDB keeps every write that resolved when a tab closes. A second tab's `createNarsil` then fails with `CONFIG_INVALID`.
- `createIndex` saves the new index's name and schema before the load starts, so an index that exists can be empty or half loaded. The worker creates the `products-loaded` index only once the checkpoint has finished, so a failed catalogue request or a tab that the user closes part-way through leaves no marker. On the next start, the worker drops the half-loaded `products` index and loads it again.
- When the engine fails to start, the worker answers every waiting message with an error. The worker then starts the engine again when it receives the next message.
- IndexedDB keeps the index on the device, but the page itself loads with no network only when the app registers a service worker that caches its files.
- A browser bundle holds no code for pattern fields, partial-word fields, or synonym sets. Until the worker registers that code, `createIndex` throws `CONFIG_INVALID` for an index with a `verbatim` field, a field whose type includes `pattern` or `partial`, or a `synonyms` list. To register it before the worker creates or loads the index, pass `patternSearch` from `@delali/narsil/pattern` to `registerPatternSearch`, `partialWordSearch` from `@delali/narsil/partial-words` to `registerPartialWordSearch`, or `synonyms` from `@delali/narsil/synonyms` to `registerSynonyms`, each of which `@delali/narsil` exports.
- In a browser, the engine keeps its worker pool off, so the engine answers every query on the thread that created it, which here is the worker that the app started.
- Send only the fields that the page displays in each message, with `document: { include: [...] }`, because the browser copies every hit that `postMessage` sends. The engine leaves vector fields out of a hit unless the query sets `document: { vectors: true }` or the index sets `returnVectors: true`.
- The transformers adapter from [vectors.md](vectors.md) also embeds in the browser, where it caches the model in the Cache API after its first use. Pass `device: 'webgpu'` to embed on the GPU where the browser supports WebGPU.
