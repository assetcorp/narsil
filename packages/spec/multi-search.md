# Narsil multi-search specification

An engine must answer one request with either independent searches or one merged search across indexes.

Embedded engines must expose `multiQuery(request)`. HTTP servers must accept JSON at `POST /multi-search`.

Single-index search must keep its execution path, defaults, and formats.

## Feature parity

Any change that adds or alters a single-index search feature must cover both independent and merged search.

Each implementation must derive both modes' requests and responses from the single-index definitions on that interface.

Every option and result field must keep its type, validation, defaults, limits, errors, and effect unless this specification states a difference.

An engine must reject incompatible combinations with the specified error and must never silently discard an option.

Continuous integration must enforce [search feature parity](conformance.md#search-feature-parity) before merge.

## Request

```text
MultiQuery {
  mode:     'independent' or 'merged' or absent
  searches: List<Search>
  merge:    Merge or absent
}

Search {
  index:    string
  query:    Query in independent mode, otherwise Query without the options in Merge
  fieldMap: Map<string, string> or absent
  weight:   float64 or absent
}

Merge {
  ranking:       'score' or 'rank' or absent
  k:             uint32 or absent
  sort:          Query.sort or absent
  facets:        Query.facets or absent
  group:         Query.group or absent
  hybrid:        Query.hybrid or absent
  rerank:        Query.rerank or absent
  includeScores: Query.includeScores or absent
  limit:         Query.limit or absent
  offset:        Query.offset or absent
  searchAfter:   Query.searchAfter or absent
  pinned:        List<IndexedPin> or absent
}
```

`Query` and `QueryResult` are the public single-index request and response on the same interface.

An `IndexedPin` must include every member of a single-index pin plus the required string `index`.

An absent `mode` means `independent`. The engine must require a non-empty list of searches, each with a valid index name and a query object.

It must reject an unknown option or an option at the wrong level with `CONFIG_INVALID` unless the single-index rules specify another error.

The engine must treat a null optional member as absent and preserve zero, false, empty lists, and null inside data values.

The server must reject duplicate JSON keys anywhere in the request with `INVALID_JSON` before it resolves any index.

## Admission

On every page the server must check the caller's access to all requested indexes before it looks up or reopens any of them.

If any check fails, the server must refuse the whole request without revealing which indexes exist.

The server must enforce single-search restrictions on fields, filters, patterns, and adapters after it resolves field mappings.

The server must enforce mandatory access filters on all hits, both hybrid rankings, aggregations, pins, and every document that a callback receives.

The implementation must publish and enforce finite limits on searches per request, concurrent searches, queued work, total work, memory, and response bytes.

It must check sizes before allocation and apply the body limit to the whole request.

All partitions must share the request budget for candidates, expansions, aggregations, fetches, retries, and abandoned work.

Each independent query must keep its [pattern and phrase work cap](algorithms.md#limits-and-matching). The coordinator must reserve the full allowance against the request budget when a node cannot report its work.

All targets of a merged search must share one such cap.

On cancellation or expiry of the request deadline, the engine must stop scheduling searches, release held states, and discard late results.

## Independent search

The engine must accept repeated indexes and return one entry per search in request order. It must reject `merge`, `fieldMap`, and `weight` with `CONFIG_INVALID`.

```text
IndependentResult {
  results: List<{ index: string, result: QueryResult } or { index: string, error: SearchError }>
}

SearchError {
  code:    string
  message: string
  details: Map<string, value> or absent
}
```

Each entry must return the single-index answer under the same cursor and partial-result rules, including an error for an invalid query or a missing index.

The engine must refuse the whole request for invalid JSON, a fault outside a query object, an access refusal, or a breach of a request limit.

## Merged search

The engine must reject repeated index identities with `CONFIG_INVALID`, even when the caller uses different names. An absent `merge` means an empty map.

The engine must accept each single-index option in exactly one place, in `merge` if `Merge` lists it and in each target's `query` otherwise.

Each target must contribute only the rankings that its single-index query requests.

The engine must apply hybrid fusion if the targets together supply keyword and vector rankings, even when each supplies only one. Otherwise it must reject `merge.hybrid` with `SEARCH_INVALID_MODE`.

### Fields

The engine must translate common paths in `merge` to local paths through each target's `fieldMap`, leaving unmapped paths unchanged.

It must read `query` by local path and reverse the mapping for comparisons across indexes.

It must reject ambiguous mappings or incompatible types among the fields that it compares with `SEARCH_INVALID_FIELD`.

A common sort must use the same value type, direction, and array mode in every target.

The engine must use common paths for facet and group keys and local paths for documents, highlights, and score components.

### Hit identity

The engine must use the pair of requested index name and document ID throughout selection, fusion, grouping, reranking, pinning, fetching, and paging.

Under [Score Order](algorithms.md#score-order) and [Sort Value Order](algorithms.md#sort-value-order), it must break ties by document ID and then by index name, both in ascending [code point order](algorithms.md#code-point-order).

### Score ranking

Without a sort, the engine must default `ranking` to `score`.

Under `score`, the engine must reject incompatible targets within each ranking with `SEARCH_INVALID_MODE` after it applies defaults and overrides.

| Ranking | Targets must agree on |
|---------|-----------------------|
| Keyword | Query text, analysis rules and revisions, synonyms, matching options, common search fields, and each field's boost and [BM25 parameters](algorithms.md#parameter-levels) |
| Vector | Query vector after conversion to binary32, dimension, metric, and embedding space |

The engine must embed identical text once per embedding configuration in a merged search.

For score comparisons across vector fields, the engine must verify a shared model, revision, and preprocessing configuration or a common non-empty space identifier that the operator assigns to each index identity and field. It must reject a space identifier in the request.

### Keyword statistics

Under `score`, the engine must use [DFS](distribution/query-routing.md#dfs-scoring-across-the-cluster) across all keyword targets, including those with one partition. For those targets it must default `scoring` to `dfs` and reject `local` or `broadcast` with `SEARCH_INVALID_MODE`.

The engine must compute the following statistics over the live documents of those targets before it filters, applies a score floor, prunes candidates, or selects a page.

For each token that any partition needs for scoring, the engine must count each document that contains the token once, regardless of how many times the token occurs.

Every contributing partition must supply that count even when its [expansions](algorithms.md#expanded-terms) omit the token. Counting a token must never add a match.

```text
N = sum of the document counts of all partitions
for each token t:
  n(t) = sum of the document frequencies of t across all partitions
for each common field f:
  length(f) = sum of the token counts of f across all partitions
  average(f) = 0 when N is 0, otherwise length(f) / N
```

A missing field contributes zero tokens. The engine must use global frequencies for groups of terms and common field paths for the order of additions in [Score Arithmetic](algorithms.md#score-arithmetic).

### Rank and field order

The engine must apply each target's filters and score floors before it weights ranks or fuses rankings.

Under `rank`, the engine must compute keyword and vector ranks separately within each index before pagination, using that target's `scoring` for keywords.

It must give a hit at one-based rank `r` the score `weight / (merge.k + r)` and order hits across indexes by that score.

The engine must default `weight` to 1 and `merge.k` to 60. It must reject a non-positive or non-finite weight, a non-positive or fractional `merge.k`, or either setting outside rank order with `CONFIG_INVALID`.

To rerank hits across incompatible score scales, the caller must select `rank` for the first stage.

With a sort, the engine must merge by the common sort and retain scores under the single-index rules.

It must reject a sort with `ranking`, a hybrid search, or `rerank` with `SEARCH_INVALID_MODE`.

### Hybrid search

The engine must merge the keyword lists and the vector lists separately before it applies [fusion](vector-index.md#fusion-strategies) once to the two global rankings.

Linear fusion must normalise each global ranking separately. Reciprocal rank fusion must count positions from one in each global ranking with `hybrid.k` as its constant.

| Request | Candidates to take from each global ranking before fusion |
|---------|-------------------|
| With `hybrid.depth`, including a reranked search | The engine must use that depth and the fixed [hybrid re-score window](vector-index.md#hybrid-search) on every page. |
| With `rerank` alone | The engine must use the first-stage depth in [Reranking](algorithms.md#reranking). |
| With neither | The engine must use `offset + limit`. |

### Facets and groups

The engine must count facets and form groups before pinning, reranking, or pagination, using only keyword matches for a hybrid search.

It must merge matching buckets before it applies each field's limit and add the largest count that it drops, or zero, to the sum of the source error bounds.

Embedded engines must follow [partition facet counting](partitioning.md#fan-out-steps). Clusters must follow [Distributed Facets](distribution/query-routing.md#distributed-facets) with the largest requested bucket count for oversampling.

The engine must combine groups under [Groups](native-core.md#groups) before it limits their members. Clusters must also follow [Distributed Grouping](distribution/query-routing.md#distributed-grouping).

Under rank order each hit must retain its rank in its index before grouping.

With a sort, every source and the coordinator must order groups by their first hit under that sort before truncation, so that they never compare incompatible scores.

Only the coordinator may call a reducer. The HTTP server must reject `group.reduce`.

### Reranking and pins

When the caller requests [reranking](algorithms.md#reranking), the engine must rerank one global window and associate each adapter score with the hit at the corresponding input position.

It must raise `RERANK_CONFIG_INVALID` if the targets lack a common default query text and the caller omits `rerank.query`.

After ranking, the engine must place each pin once at its zero-based position under [Pinned Documents and Pages](native-core.md#pinned-documents-and-pages), using the first occurrence of each pair.

It must reject a pin outside the requested indexes with `CONFIG_INVALID`, skip missing or inaccessible documents, and give each placed hit a score of zero wherever the response includes scores.

## Results

A merged search must return one `QueryResult` with the requested index name in `index` on each hit, including each hit in a group.

| Member | Rule |
|--------|------|
| `elapsed` | The engine must report the wall time of the whole search in milliseconds. |
| `document` | The engine must apply the target's [projection](partitioning.md#document-projection) to page and group hits. |
| `scoreComponents` | The engine must report the statistics that it uses for scoring. |
| `analysisStale` | The engine must set this flag if any target reports stale analysis. |
| `coverage` | The engine must count each partition once per index across rankings and retries. |

The engine must fail a merged search unless every required partition contributes, regardless of `allowPartialResults`.

For keyword or vector search, the engine must sum the counts before pagination and set `countExact` to true exactly when every target reports an exact count.

For a hybrid count, the engine must take the first `hybrid.depth` hits of each global ranking, or the first `d + offset + limit` when the caller omits the depth.

It must count distinct identities across those lists before fusion and set `countExact` to true exactly when both lists contain every match.

Reranking must preserve `count` and `countExact` for the same request without `rerank`.

The engine must account for pins once under [Deep Pagination](partitioning.md#deep-pagination).

The HTTP server must check the response limit before it sends status 200 for a successful request, including an independent search with item errors.

Servers and clients must apply [Score Encoding](algorithms.md#score-encoding) to every result, including groups and streamed responses.

## Merged pages

The engine must apply `offset` and `limit` once to the final order under [Deep Pagination](partitioning.md#deep-pagination).

A limit of zero must preserve counts and aggregations and return no hits or cursor.

Let `d` be the cursor depth or zero on the first page. The engine must check the following limits before allocating space for candidates.

| Search | The engine must raise `SEARCH_RESULT_WINDOW_EXCEEDED` when |
|--------|-------------------------------------------------------------|
| All searches | `offset + limit` exceeds the result window. |
| Rank order, vector search, or reranking | `d + offset + limit` exceeds the result window. |
| Fixed hybrid depth | `d + offset` reaches or exceeds `hybrid.depth`. |

The engine must place pins as if it holds the complete ranking, excluding each placed identity from its ordinary position on every page.

It must fetch enough candidates to fill the page when removing a pin exposes another match.

With `hybrid.depth`, the engine must cut the fused ranking to that depth before reranking and retain at most that many positions after pinning.

For a hybrid search without a depth or a reranker, the engine must omit the cursor and reject `searchAfter` with `SEARCH_INVALID_CURSOR`.

### Cursor

The engine must encode a merged cursor as base64 of a UTF-8 JSON object with the following fields.

| Field | Value |
|-------|-------|
| `m` | The merged cursor version is 1. |
| `q` | The binding is the SHA-256 digest of the stream below in lowercase hexadecimal. |
| `d` | The depth is the number of positions through the end of the page, including skipped hits and pins. |
| `i` | The zero-based position of the anchor's index in `searches` identifies the source. |
| `a` | The anchor is the last ordinary document ID up to the end of the page. |
| `s` | A relevance anchor carries its score under [Score Encoding](algorithms.md#score-encoding). |
| `k` | A sorted anchor carries its sort values in sort order. |

Every cursor must include `m`, `q`, and `d`. When only pins precede the next page, the engine must omit all anchor fields.

Otherwise it must include `i`, `a`, and exactly one of `s` and `k`. The reader must reject any other shape, including duplicate or extra keys.

The engine must use the `write` operation in [Cursor Binding](partitioning.md#cursor-binding) to form the binding stream.

```text
targets = an empty list
for each search in request order:
  append [index, indexIdentity, fieldMap, weight, query] to targets
write(stream, ['multi-search', 1, targets, merge])
```

The writer must bind the request before field translation or embedding. It must use an empty map for an absent `fieldMap` or `merge`, and 1 for an absent weight. It must omit absent map members and the following options.

| Map | Members to omit |
|-----|-----------------|
| `query` | `document`, `highlight`, `includeScoreComponents` |
| `merge` | `limit`, `offset`, `searchAfter`, `facets`, `group`, `includeScores` |

The writer must bind each sort as an ordered list of `[field, direction, effectiveMode]` triples and each vector as in [Cursor Binding](partitioning.md#cursor-binding).

It must bind the effective keyword `scoring`, the effective `ranking` without a sort, and the effective `merge.k` under rank order.

For the index identity it must use the resolved `indexUuid` in a cluster and a stable identifier that changes on index recreation elsewhere.

The reader must enforce the size, ID, depth, and sort value bounds of [Cursor Format](partitioning.md#cursor-format), with a maximum depth of `2^53 - 1`.

It must raise `SEARCH_INVALID_CURSOR` for any violation, including a binding or version mismatch, an invalid index position, an unverifiable identity, or an anchor that disagrees with the sort.

The engine must reject a merged cursor on a single-index query and a single-index cursor on a merged query with `SEARCH_INVALID_CURSOR`.

Under rank order, vector search, hybrid search, or reranking, the engine must resume the final order at position `d`.

Otherwise it must resume pin placement at `d` and seek past the [anchor](#hit-identity), starting with the first ordinary hit when no anchor exists.

In either case it must then skip the requested offset.

The engine must return a cursor exactly when the page contains hits and another page is reachable. A page of pins alone must retain any previous anchor.

Each page must read the current states of the indexes. A cursor must grant no access to a held state or a document.

## Native and portable search

Both modes must reuse the single-index search operations.

On the [native path](native-core.md), the core must perform all search operations, including the reduction of statistics, cross-index comparisons, rank weighting, fusion, and final page selection.

The host may manage memory, schedule work, exchange messages, call registered adapters and reducers, and encode results in the order that the core returns.

The portable implementation must match the core's answers, errors, arithmetic, and work limits. Both paths must accept each other's cursors for the same index identities.

### Numeric ranges

The core must retain 32-bit local ordinals.

Merged search must use unsigned 64-bit totals for document counts, document frequencies, field lengths, hit counts, coverage, facet counts, and facet error bounds.

The core must preserve that width throughout [Keyword Score](native-core.md#keyword-score), including posting lists, groups, and phrases.

The engine must check every sum against the [transport integer limit](distribution/transport.md#wire-format), including intermediate totals in embedded search.

```text
add(total, part):
  when part > (2^53 - 1) - total:
    raise SEARCH_TOTAL_OVERFLOW
  return total + part
```

The engine must divide once after summing field lengths and compute averages, scores, and `k + rank` in binary64 under [Score Arithmetic](algorithms.md#score-arithmetic).

It must never narrow a total or an average to fit a single-index message or operation.

For eight partitions with 536,870,912 documents each, the engine must use 4,294,967,296 for `N`. If a field holds 4,294,967,297 tokens across those partitions, its average must be `1 + 2^-32`.

### Fusion keys

For both [fusion strategies](native-core.md#fusion), the core must assign the same key to two entries if and only if their index and document ID match.

It must assign `idRanks` in [hit identity order](#hit-identity) regardless of input order.

| Score | Keyword ranking | Vector ranking |
|-------|-----------------|----------------|
| 1 | `products/42` | `articles/42` |
| 0 | `articles/42` | `products/42` |

For these rankings, reciprocal rank fusion with `k` equal to 60 must give each hit `1 / 61 + 1 / 62`.

Linear fusion with `alpha` equal to 0.5 must give each hit 0.5.

With a depth of two and a page size of one, both strategies must return `articles/42` on the first page and `products/42` on the second.

## Cluster execution

The coordinator must use the single-index protocol for each independent query and the [merged search protocol](distribution/multi-search.md) for merged search.

A merged search must read [one state per copy](partitioning.md#one-state-per-search) through the last fetch, including when an embedded engine uses workers.

## Errors

The implementation must preserve single-index error codes and HTTP statuses unless this document specifies a different error.

| Code | HTTP status | Condition |
|------|-------------|-----------|
| `CONFIG_INVALID` | 400 | The request breaks a structural rule or exceeds the configured number of searches. |
| `SEARCH_WORK_CAP_EXCEEDED` | 400 | The request exceeds the work cap. |
| `PAYLOAD_TOO_LARGE` | 413 | The HTTP request exceeds the body limit. |
| `SEARCH_RESPONSE_TOO_LARGE` | 422 | The result exceeds the response byte limit. |
| `SEARCH_TOTAL_OVERFLOW` | 422 | A total exceeds the exact integer range. |
| `TOO_MANY_REQUESTS` | 429 | The implementation cannot admit the work within its concurrency or memory limit. |
| `MULTI_SEARCH_NOT_READY` | 503 | The coordinator cannot verify the index identity or only incompatible or unregistered copies can serve a partition. |
