# Search several indexes in one request

Use `multiQuery` to search several indexes in one call. For example, a catalogue can show books and films in separate sections or in one list. Keep the default mode to give each section a separate page size. For one list, set `mode` to `merged` so that Narsil ranks the hits across both indexes before it selects a page.

## Keep the results separate

Give each entry in `searches` an index and the [search options](full-text-search.md) that you'd pass to `query` for that index. You can search the same index more than once.

```ts run
import { createNarsil } from '@delali/narsil'

const engine = await createNarsil()
try {
  await engine.createIndex('books', { schema: { title: 'string' } })
  await engine.insert('books', { id: '42', title: 'Solaris' })

  const { results } = await engine.multiQuery({
    searches: [
      { index: 'books', query: { term: 'solaris', limit: 5 } },
      { index: 'films', query: { term: 'solaris', limit: 3 } },
    ],
  })
  for (const entry of results) {
    console.log(entry.index, 'error' in entry ? entry.error.code : entry.result.count)
  }
} finally {
  await engine.shutdown()
}
```

Narsil returns one entry per search in request order, even when a query fails. The program creates only the books index, so it prints `books 1` followed by `films INDEX_NOT_FOUND`.

To fetch the next page for one section, pass that entry's `result.cursor` as `query.searchAfter` for that search.

## Show one page across indexes

Include each index once. Keep the search terms, fields, filters, and document settings in each `query`. Put the page size in `merge.limit` so that it applies to the whole page.

```ts run
import { createNarsil } from '@delali/narsil'

const engine = await createNarsil()
try {
  const indexes = ['films', 'books']
  for (const index of indexes) {
    await engine.createIndex(index, { schema: { title: 'string' } })
    await engine.insert(index, { id: '42', title: 'Solaris' })
  }

  const searches = indexes.map(index => ({ index, query: { term: 'solaris' } }))
  const request = { mode: 'merged' as const, searches, merge: { limit: 1 } }
  let page = await engine.multiQuery(request)
  for (;;) {
    for (const hit of page.hits) console.log(hit.index, hit.id)
    if (!page.cursor) break
    page = await engine.multiQuery({
      ...request,
      merge: { ...request.merge, searchAfter: page.cursor },
    })
  }
} finally {
  await engine.shutdown()
}
```

The program prints `books 42` on the first page and `films 42` on the second. Narsil keeps both hits because it identifies each document by its index and ID. When scores tie, Narsil orders the hits by document ID and then by index name.

Keep the searches and their order unchanged when you pass the cursor back in `merge.searchAfter`. If you change the search terms or reorder the indexes, Narsil will reject the cursor with `SEARCH_INVALID_CURSOR`.

Use `merge.facets` or `merge.group` to [count or group matches](filters-facets-and-pagination.md) across the indexes. Set `merge.limit` to zero if you need only the counts and groups. Check `countExact` before you display `count` as an exact total.

To pin the book at the top of the list, set `merge.pinned` to `[{ index: 'books', docId: '42', position: 0 }]`. The film keeps its place among the other matches because the pin applies only to the book.

## Choose how to rank the hits

By default, Narsil calculates BM25 scores with statistics from all the indexes in the keyword search. The same word can be common in one index and rare in another, so Narsil counts the documents that contain it across both before it scores either set of matches.

Use the same query text, analysis rules, matching options, and field scoring settings for this comparison. If the books index uses `title` and the films index uses `name`, put `fieldMap: { title: 'name' }` beside `index: 'films'`. Use `name` in the film query and the common field `title` in `merge`.

For vector scores, use the same query vector, metric, and embedding space. If you supply vectors directly, set the same space identifier for both fields in the engine's `vectorSpaces` settings only if the same model, revision, and preprocessing produced the vectors. Narsil rejects incompatible score comparisons with `SEARCH_INVALID_MODE`.

When scores use different scales, set `merge.ranking` to `'rank'`. Narsil uses each hit's position in its index, starting at 1, to calculate `weight / (k + position)`. Each index has a default `weight` of 1, while `merge.k` defaults to 60. To give books more weight, put `weight: 2` beside `index: 'books'`.

For a [hybrid search](hybrid-search.md), Narsil combines the keyword lists across indexes and the vector lists across indexes before it fuses the two rankings. To page through a hybrid search without a reranker, set `merge.hybrid.depth` on the first request and keep it the same on later pages.

To order the hits by a field, use `merge.sort` with a common field of the same type in each index. Omit `merge.ranking` when you sort by a field. Narsil rejects a field sort with hybrid search or [reranking](reranking.md).

## Send the request over HTTP

Pass the same request to [`client.multiQuery`](client.md) or send it as JSON to `POST /multi-search`.

```json skip
{
  "mode": "merged",
  "searches": [
    { "index": "films", "query": { "term": "solaris" } },
    { "index": "books", "query": { "term": "solaris" } }
  ],
  "merge": { "limit": 1 }
}
```

The [TypeScript server](http-server.md) calls your `onRequest` hook for `POST /multi-search` and for the search path of each distinct index. In this example, the hook must allow both `POST /indexes/films/search` and `POST /indexes/books/search`. If the hook denies access to either index, the server will reject the whole request in either mode.

## Stay within the request limits

Send between 1 and 32 searches per request. The TypeScript engine accepts up to eight multi-search requests at once. If all eight slots are in use, the engine will reject the next request with `TOO_MANY_REQUESTS`.

The engine limits each request to 8 MiB of input and 100,000 candidate entries across the searches. If the response exceeds 16 MiB, the engine will return `SEARCH_RESPONSE_TOO_LARGE`. Reduce the page size or [select fewer document fields](full-text-search.md#choosing-what-comes-back) to make the response smaller.
