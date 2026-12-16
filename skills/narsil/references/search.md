# Keyword search, filters, facets, and pagination

## A catalogue search

<!-- example setup
import type { Narsil } from '@delali/narsil'
declare const narsil: Narsil
-->
```ts
await narsil.createIndex('products', {
  schema: {
    title: 'string',
    description: 'string',
    brand: 'enum',
    category: 'enum',
    price: 'number',
    inStock: 'boolean',
    tags: 'string[]',
    name: 'string:sortable',
  },
})

const results = await narsil.query('products', {
  term: 'wireles hedphones',
  tolerance: 1,
  filters: { fields: { inStock: { eq: true }, price: { lte: 200 } } },
  facets: {
    brand: { limit: 10 },
    inStock: {},
    price: { ranges: [{ from: 0, to: 50 }, { from: 50, to: 150 }, { from: 150, to: 1000 }] },
  },
  boost: { title: 2 },
  highlight: { fields: ['title'] },
  limit: 20,
})
```

- The engine scores a query with BM25 and admits a document that holds any one of the query's terms. Set `termMatch: 'all'`, or a number of terms, to demand more.
- To tune BM25, pass `bm25: { k1, b, fields: { title: { k1, b } } }` on `createIndex` or on a query, or replace an index's setting on a live index with `narsil.updateBM25(index, bm25)`. `k1` takes values from 0 to 1,000, and `b` takes values from 0 to 1. For each field, a value on the search takes precedence over a value on the index, while a value for the field takes precedence over a value for every field at the same level.
- `tolerance` defaults to 0, so a misspelt word matches nothing until you set it to 1 or 2. The engine applies it only to indexed terms that share the first `prefixLength` characters with the query term, 2 by default, so a word with a typo in its first two letters matches nothing.
- For search as you type, set `prefix: true`, which completes the last word. `narsil.suggest(index, { prefix, limit })` returns whole terms for a dropdown.
- To find `proof` inside `waterproof`, declare the field as `string:partial` and set `partialWords: true` on the query. The engine then matches each query word of three or more characters inside the longer words of that field, although it ranks those matches below whole-word matches.
- The engine stems text, so `bicycles` matches `bicycle`. Under `exact: true`, the engine turns off tolerance, prefix completion, and partial-word matching.
- Words inside double quotes in `term` form a phrase, which a document has to hold side by side and in that order inside one field. The engine matches a phrase through the term positions that an index records, so it throws `SEARCH_INVALID_PHRASE` for a phrase on an index that you created with `trackPositions: false`.
- Give `createIndex` a `synonyms` list so that a search for one word also matches another. A rule such as `{ words: ['sofa', 'couch'] }` works in both directions, while `{ word: 'tv', synonyms: ['television'] }` adds `television` to a search for `tv` but adds nothing to a search for `television`. `narsil.updateSynonyms(index, rules)` replaces the set on a live index.

## Filters and facet counts

- `filters.fields` takes `eq` and `ne` on numbers, booleans, and whole-value text, `gt`, `gte`, `lt`, `lte`, and `between` on numbers, `in`, `nin`, `startsWith`, and `endsWith` on whole-value text, `containsAll`, `matchesAny`, and `size` on lists, and `exists`, `notExists`, `isEmpty`, and `isNotEmpty` on any field that the schema declares. Whole-value text is an `enum`, a `verbatim`, or a `string:pattern` field, or a list of one of them. Combine expressions with `and`, `or`, and `not`.
- On a pattern field, which is a `verbatim` field or a text field whose type includes `pattern`, `filters.fields` also takes `contains`, `wildcard`, as in `INV-*-2024`, and `regex`. With `caseFold: true` beside any of those tests, the engine compares case folds, so `error` matches `ERROR`. With `tolerance: 1` or `2` beside `eq`, the engine also matches a value within that many edits of the text.
- The engine throws `SEARCH_INVALID_FILTER` for an operator that the field's type lacks, such as `startsWith` on a number.
- The engine answers every filter test from an index, so it throws `SEARCH_INVALID_FILTER` for a whole-value test, such as `eq`, `in`, or `startsWith`, on a `string` or `string[]` field without the `pattern` option. Declare a field that a filter tests by whole value as `enum`, `verbatim`, or `string:pattern` for that reason. The engine throws `SEARCH_INVALID_FIELD` for a filter on a field outside the schema.
- A filter holds at most 1,024 tests across all of its nested expressions, and each `in`, `nin`, `containsAll`, or `matchesAny` list holds at most 65,536 values.
- The engine counts `facets` over every document that matches the term and the filters, whatever `limit` the query sets, so `limit: 0` returns the counts alone. Each facet result holds `values`, keyed by value as a string, and an `errorBound`, where 0 means that every count is exact.
- A facet on a number field takes `ranges`, while a boolean facet keys its counts under `'true'` and `'false'`. The engine counts a plain `string` field by whole values, so declare each field whose values a sidebar lists with counts as `enum`.
- A query with no `term` and no `vector` matches nothing. To list documents by filter alone, call `narsil.listDocuments(index, { filters, sort, limit, cursor })`, which takes the same `filters` and `sort` and returns no facets.

## Sorting, grouping, and pages

- `sort: { price: 'asc' }` orders by field value in place of relevance, while a list such as `[{ field: 'price', direction: 'asc' }, { field: 'name', direction: 'asc' }]` sorts by several fields in that order. A sorted hit has no `score` unless the query sets `includeScores: true`.
- `group: { fields: ['brand'], maxPerGroup: 3 }` returns `results.groups`, each with its field values and best hits.
- For the next page, repeat the same query with `searchAfter: results.cursor`, and stop once `cursor` is absent. `offset` also pages through results, although a deep offset makes the engine do more work for each query. The HTTP server refuses an `offset` past 10,000.
- `results.count` holds the total number of matches, while `narsil.preflight(index, params)` returns that count without building any hits.
- `pinned: [{ docId, position }]` places chosen documents at fixed positions.

## Highlighting

With `highlight: { fields }`, each hit includes `highlights[field]`, which holds a `snippet` with each match wrapped in `<mark>` tags and the `positions` of each match as character offsets into the stored field. The snippet holds about 200 characters of the field around its densest run of matches, while `maxSnippetLength` sets that length. The engine leaves the text of the field unescaped, so escape the text between the tags, or build the markup yourself from `positions`, before you insert a snippet into HTML.

## Geosearch

Declare a `geopoint` field and store `{ lat, lon }` in degrees. Filter it inside a query that has a `term`, or through `listDocuments`:

<!-- example setup
import type { Narsil } from '@delali/narsil'
declare const narsil: Narsil
-->
```ts
const withinRadius = await narsil.listDocuments('stores', {
  filters: { fields: { location: { radius: { lat: 5.5502, lon: -0.2174, distance: 50, unit: 'km' } } } },
})
const withinArea = await narsil.listDocuments('stores', {
  filters: {
    fields: {
      location: {
        polygon: {
          points: [
            { lat: 5.4, lon: -0.4 },
            { lat: 5.4, lon: 0.1 },
            { lat: 5.8, lon: 0.1 },
            { lat: 5.8, lon: -0.4 },
          ],
        },
      },
    },
  },
})
```

`unit` takes `'km'`, `'mi'`, or `'m'`. `inside: false` flips either test. List a polygon's corners counter-clockwise. A sort or a facet can't use a `geopoint` field.
