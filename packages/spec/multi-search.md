# Narsil Multi-search Specification

An implementation must accept one request for independent searches or for one merged search across indexes.

An embedded engine must expose `multiQuery(request)`. An HTTP server must accept the request as a JSON object at `POST /multi-search`. An implementation must keep the single-index search path, defaults, and formats unchanged.

## Request

```text
MultiQuery {
  mode:     'independent' or 'merged' or absent
  searches: List<Search>
  merge:    Merge or absent
}

Search {
  index:    string
  query:    Query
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
  includeScores: boolean or absent
  limit:         uint32 or absent
  offset:        uint32 or absent
  searchAfter:   string or absent
  pinned:        List<{ index: string, docId: string, position: uint32 }> or absent
}
```

`Query` is the complete public single-index search request on the same interface. Each member keeps its single-index type, validation, default, and effect except where this document specifies a different rule.

An absent mode means `independent`. The engine must require a non-empty list of searches, each with a valid index name and a query object. It must reject unknown options and options at the wrong level with `CONFIG_INVALID` unless a single-index rule specifies a more precise error.

The engine must treat null as absent for optional request members, preserve null inside data values, and distinguish zero, false, and an empty list from absence. The server must reject duplicate JSON keys anywhere in the request with `INVALID_JSON` before it resolves any index.

## Admission

Before it looks up or reopens any index, the server must check that the caller may search every requested index. If any check fails, it must refuse the whole request without revealing which indexes exist. It must repeat these checks on every page. A cursor, a pin, or a field mapping must never extend that access.

The server must apply its single-search access rules to every target, including restrictions on fields, filters, patterns, and adapters. It must enforce mandatory access filters on every hit, both legs of a hybrid search, every aggregation, each pin, and every document that it passes to a callback.

The implementation must publish and enforce finite limits on searches per request, concurrent searches, total work, memory, and response bytes. It must apply the request body limit once to the whole body. It must charge every target, partition, candidate window, expansion, aggregation, fetch, and retry to the same request, including work that it abandons.

Each independent query must keep its [pattern and phrase work cap](algorithms.md#limits-and-matching). The coordinator must reserve the full allowance of each independent query against the request limit where a node cannot report its work. A merged search must share one cap across all targets.

The implementation must check each sum and product before it allocates memory or starts work. It must bound the queue and share the caller's deadline and cancellation across all searches. It must stop scheduling work on cancellation, release held states, and discard late answers.

## Independent Search

The implementation must reject `merge`, `fieldMap`, and `weight` in independent mode. It must accept repeated indexes and preserve the order of the request regardless of the order in which the searches finish.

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

For each entry the engine must return the result or error of the corresponding single-index search, including its cursor and partial-result policy. It must report a fault inside a query object or a missing index only in that entry. Invalid JSON, a fault outside a query object, an access refusal, or a breach of a request limit must fail the whole request.

## Merged Search

The implementation must reject repeated indexes, including two references to the same index identity. An absent `merge` means an empty map. The implementation must accept the following options at one level only.

| Level | Options |
|-------|---------|
| Each `query` | `term`, `fields`, `filters`, `boost`, `bm25`, `scoring`, `minScore`, `termMatch`, `tolerance`, `prefixLength`, `prefix`, `partialWords`, `exact`, `mode`, `vector`, `highlight`, `includeScoreComponents`, `document` |
| One `merge` | `facets`, `sort`, `group`, `limit`, `offset`, `searchAfter`, `pinned`, `hybrid`, `rerank`, `includeScores` |

The engine must resolve each query's search mode as for a single index. A merged search is hybrid if the targets together supply both keyword and vector rankings, even when each target supplies only one. Each target contributes only to the rankings that its query requests. The engine must reject `merge.hybrid` on any other search with `SEARCH_INVALID_MODE`.

### Fields

Each `fieldMap` maps a common field path to a field path in that index. An omitted path maps to itself. The engine must resolve every field in `merge` through that map and read the fields in `query` by their local paths.

For comparison across indexes, the engine must translate each local search field back to its common path. Among the fields that the operation uses, each common path must correspond to one local path and vice versa. The engine must reject an ambiguous mapping or incompatible field types with `SEARCH_INVALID_FIELD`. A mapped sort must use the same value type, direction, and array mode in every index.

The engine must return facet and group keys under their common paths. It must keep local paths in documents, highlights, and score components.

### Hit Identity

The engine must identify a document by the pair of its requested index name and its document ID throughout selection, fusion, grouping, reranking, pinning, fetching, and paging.

The engine must follow [Score Order](algorithms.md#score-order) or [Sort Value Order](algorithms.md#sort-value-order). Wherever the order breaks a tie by document ID, it must compare the IDs first and then the index names, both in ascending [code point order](algorithms.md#code-point-order).

### Score Ranking

Unless the caller supplies a sort, the engine must use `score` when `ranking` is absent. The following compatibility checks apply only to targets that contribute to the same leg under `score`. The engine must reject incompatible scores with `SEARCH_INVALID_MODE` and must never switch to rank order implicitly.

For keyword scores, the targets must use the same query text, analysis rules and revisions, synonyms, matching options, and common search fields. Each common field must have the same effective boost and [BM25 parameters](algorithms.md#parameter-levels). The engine must compare the effective settings after it applies defaults and overrides.

For vector scores, the targets must use the same query vector, dimension, metric, and embedding space. The engine must resolve identical text through the same embedding configuration once per merged request and compare the vectors after conversion to binary32.

The engine must verify a shared space from a common model, revision, and preprocessing configuration or from a common non-empty space identifier that the operator assigns to each index identity and vector field. It must accept no such identifier from a search request. Only comparisons across targets require proof of a shared space.

The engine must apply each target's filters and score floors at the same stage as in a single-index search, before rank weighting or fusion.

### Keyword Statistics

For score ranking the engine must use [DFS](distribution/query-routing.md#dfs-scoring-across-the-cluster) across every target that contributes to the keyword ranking, including indexes with one partition. An absent `scoring` means `dfs` in this case. The engine must reject `local` and `broadcast` with `SEARCH_INVALID_MODE` where the order requires shared keyword scores.

The engine must collect statistics before it applies a score floor, prunes by score, or selects a page. It must count each live document once in its partition, before query filters. A document contributes once to the frequency of each token that it contains.

The engine must retain the partition's [expansion rules](algorithms.md#expanded-terms) and limits. It must collect the union of the tokens that any partition needs for scoring, including phrase tokens, synonyms, typo matches, completions, partial words, and folded variants. It must count each token in every partition, including those that omit it from their expansions, without extending the matches of those partitions.

```text
N = sum of the document counts of all partitions
for each token t:
  n(t) = sum of the document frequencies of t across all partitions
for each common field f:
  length(f) = sum of the token counts of f across all partitions
  average(f) = 0 when N is 0, otherwise length(f) / N
```

A missing field in a document contributes zero tokens. The engine must use the common field paths for the order of additions in [Score Arithmetic](algorithms.md#score-arithmetic). It must compute the frequency of a group of terms from the global token frequencies.

### Rank and Field Order

With `ranking` set to `rank`, the engine must rank each index separately under that query's `scoring` setting. It must give a hit at one-based rank `r` in its index the score `weight / (k + r)`, then order the hits across indexes by that score. It must count ranks before pagination and apply this rule separately to each leg of a hybrid search.

The engine must default `weight` to 1 and `merge.k` to 60. It must require a positive finite weight and a positive integer `k`. It must reject either option outside rank order with `CONFIG_INVALID`. The constant in `hybrid.k` applies only to fusion.

Rank order may combine incompatible score scales. For a joint rerank of such results the caller must select rank order for the first stage.

With `sort`, the engine must merge by the common sort and retain the original scores wherever the single-index rules require them. It must reject a sort with `ranking`, a hybrid search, or `rerank` with `SEARCH_INVALID_MODE`.

### Hybrid Search

The engine must build one keyword ranking and one vector ranking across the indexes before it applies [hybrid fusion](vector-index.md#fusion-strategies) once. Linear fusion must normalise each global list separately. Reciprocal rank fusion must count positions from one in each global list.

The engine must apply [Hybrid Search](vector-index.md#hybrid-search) to the merged lists. With `hybrid.depth`, the engine must take up to that many candidates from each global list on every page and retain at most that many fused hits. Without it, each global list must supply up to `offset + limit` hits, or the first-stage depth of [Reranking](algorithms.md#reranking) when the query requests a reranker.

### Facets and Groups

The engine must count facets and form groups before pinning, reranking, or pagination. For a hybrid search it must use the keyword matches alone, before fusion.

The engine must merge matching buckets across indexes before it applies each facet's limit. An embedded engine must count every matching value. A cluster coordinator must follow [Distributed Facets](distribution/query-routing.md#distributed-facets) with the largest requested bucket count for oversampling and each field's separate limit for the final cut. It must add the largest count that the final cut omits to the sum of the source error bounds, using zero if it drops nothing.

The engine must apply [Distributed Grouping](distribution/query-routing.md#distributed-grouping) across all sources before it limits the groups or their members. Under rank order it must use each hit's rank in its index before grouping. With a sort it must order groups by their first hit under the common sort so that it never compares incompatible scores. The embedded coordinator alone must call a group reducer. The HTTP server must reject `group.reduce`.

### Reranking and Pins

When the caller requests [reranking](algorithms.md#reranking), the engine must apply it once to the global window. It must raise `RERANK_CONFIG_INVALID` if the targets lack a common default query text and the caller omits `rerank.query`. The engine must associate each adapter score with the hit at the corresponding input position.

After ranking, the engine must place each pin once at its zero-based position in the global order under [Pinned Documents and Pages](native-core.md#pinned-documents-and-pages). It must keep the first occurrence of each pair and assign a placed hit a score of zero wherever the response includes scores. It must reject a pin outside the requested indexes with `CONFIG_INVALID` and skip a document that the target lacks or the caller cannot read.

## Results

Merged search must return one `QueryResult` with the requested index name in `index` on each hit, including each hit in a group. The engine must report the wall time of the whole search in milliseconds in `elapsed`. It must preserve every requested score, score component, highlight, facet, and group, including a group's `reduced` value or `reducerError`.

The engine must apply the [document projection](partitioning.md#document-projection) of the hit's index to page and group hits. It must report the statistics that it uses for scoring in the score components. It must set `analysisStale` if any target reports stale analysis.

The engine must count each partition once per index in `coverage`, even when it reads both legs or retries. It must fail a merged search unless every required partition contributes, regardless of `allowPartialResults`.

For a keyword or vector search, the engine must sum the target counts before pagination. It must set `countExact` to true if and only if every target reports an exact count.

For a hybrid search, the engine must count the distinct identities in the two global candidate lists before it cuts the fused list. It must set `countExact` to true if and only if both lists contain every match.

For every mode the engine must then adjust the count and its exactness for pins under [Deep Pagination](partitioning.md#deep-pagination).

The HTTP server must check the response limit before it sends a success status. It must return status 200 for a successful request, including an independent search with item errors. Servers and clients must apply [Score Encoding](algorithms.md#score-encoding) to every result, including groups and streamed responses.

## Merged Pages

The engine must apply `offset` and `limit` once to the final order. It must enforce the [result window](partitioning.md#deep-pagination) on that page. A limit of zero must return no hits or cursor and must preserve the counts and requested aggregations.

Let `d` be the cursor depth or zero on the first page. For rank order, vector search, or reranking, the engine must reject `d + offset + limit` above the result window with `SEARCH_RESULT_WINDOW_EXCEEDED`. It must check the sum before it allocates space for candidates.

The engine must page as if it places all pins once in the complete order. It must remove each placed identity from its ordinary position on every page, including a page that follows the pin. It must fetch enough candidates to fill the page where removing a pin exposes another match.

For a fixed hybrid depth, the engine must limit the fused list to that depth and retain only the first `depth` positions after pinning. It must reject `d + offset` at or above that depth with `SEARCH_RESULT_WINDOW_EXCEEDED`. For a hybrid search without a depth or a reranker, it must return no cursor and reject `searchAfter` with `SEARCH_INVALID_CURSOR`.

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

The engine must include `m`, `q`, and `d`. It must include `i`, `a`, and exactly one of `s` and `k` for an ordinary anchor. It must omit all anchor fields when only pins precede the next page. A reader must reject any other shape, including duplicate or extra keys.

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

The writer must bind each sort as an ordered list of `[field, direction, effectiveMode]` triples and each vector as in Cursor Binding. It must bind the effective `scoring` for each keyword query and the effective `ranking` where the request has no sort. For rank order it must bind the effective `merge.k`.

The writer must use the resolved `indexUuid` in a cluster. Elsewhere it must use an identity that stays constant for the lifetime of the index and changes if the caller drops and recreates it. The engine must reject a cursor when it cannot verify that identity.

The reader must reject a malformed cursor, a single-index cursor, an unknown version, a binding mismatch, or an invalid index position with `SEARCH_INVALID_CURSOR`. It must enforce the size, ID, depth, and sort value bounds of [Cursor Format](partitioning.md#cursor-format). It must reject a depth above `2^53 - 1`, a score for a sorted anchor, or sort values that disagree with the sort in number or type. A single-index search must reject a merged cursor.

For rank order, vector, hybrid, or reranked results, the engine must resume the final order at position `d`. For every other search it must resume pin placement at `d` and seek past the anchor under [Hit Identity](#hit-identity), starting with the first ordinary hit if the cursor has no anchor. In both cases it must then skip the requested offset.

The engine must return a cursor for every non-empty page with another reachable page, including a page of pins alone. It must omit the cursor otherwise. It must retain the previous anchor if a page of pins follows an ordinary hit. Each page must read the current states of the indexes. A cursor must grant no access to a held state or a document.

## Native and Portable Search

An implementation must reuse the single-index search operations for both modes. On the [native search core](native-core.md) path, the core must perform all search operations, including the reduction of statistics, cross-index comparisons, rank weighting, fusion, and final page selection. The host may manage memory, schedule work, exchange messages, call registered adapters and reducers, and encode results. It must not reorder the core's answer.

The portable implementation must return the same hits, order, scores, counts, aggregations, and errors for the same inputs under the native core's arithmetic and work limits. Both paths must accept each other's cursors for the same index identities.

### Numeric Ranges

The core must retain 32-bit local ordinals. For merged search it must accept unsigned 64-bit `totalDocuments` and document frequencies throughout [Keyword Score](native-core.md#keyword-score), including posting lists, groups, and phrases. It must also use unsigned 64-bit totals for field lengths, hit counts, coverage, facet counts, and facet error bounds.

The engine must check an addition before it performs it. The [transport integer limit](distribution/transport.md#wire-format) applies to every total, including intermediate totals in an embedded search.

```text
add(total, part):
  when part > (2^53 - 1) - total:
    raise SEARCH_TOTAL_OVERFLOW
  return total + part
```

The engine must divide once after summing field lengths. It must compute averages and scores in binary64 under [Score Arithmetic](algorithms.md#score-arithmetic). It must add `k` to a rank in binary64. It must not narrow a total or an average to fit a single-index message or operation.

For eight partitions with 536,870,912 documents each, the engine must use 4,294,967,296 for `N`. If a field holds 4,294,967,297 tokens across those partitions, its average must be `1 + 2^-32`.

### Fusion Keys

For [Fusion](native-core.md#fusion), the core must assign the same key to two entries if and only if their index and document ID match. It must assign `idRanks` in [hit identity order](#hit-identity), independent of the order in which the entries arrive. These rules apply to both fusion strategies.

Let the keyword list hold `products/42` followed by `articles/42`, and the vector list hold `articles/42` followed by `products/42`. With `k` equal to 60, each hit must score `1 / 61 + 1 / 62` under reciprocal rank fusion. With scores of 1 then 0 in each list and `alpha` equal to 0.5, each hit must score 0.5 under linear fusion. With a depth of two and a page size of one, both strategies must return `articles/42` on the first page and `products/42` on the second.

## Cluster Execution

An independent search must use the existing single-index protocol for each query. A merged search must use the following rules for local and remote partitions alike.

The coordinator must resolve each requested index to its [serving generation](distribution/cluster.md#generation) and read its identity, partition assignments, analysis generation, and BM25 settings once per try. It must select one eligible [copy](distribution/query-routing.md#replica-selection) per partition on a registered node of specification version 1.7 or a compatible later version. It must fail with `MULTI_SEARCH_NOT_READY` where only older or unverified copies can answer.

Each copy must retain [one state](partitioning.md#one-state-per-search) from before it collects statistics until the last read of that partition. That state must cover expansion, both hybrid legs, aggregation, score components, pins, and every fetch. Different partitions may take their states at different times. An embedded engine must hold the same state across these operations even when it uses workers.

A copy must release its write locks before it waits for a network reply or calls an adapter. It must preserve the state that the search reads without blocking writes between messages.

### Messages

For each remote partition the coordinator must send `query.multi` through the [node transport](distribution/transport.md#transport-messages). Each message addresses one partition. The data node must answer with `query.multi_result` on success or `query.multi.error` on failure.

```text
MultiRequest {
  operation:   'open' or 'stats' or 'search' or 'ranks' or 'fetch' or 'close'
  indexName:   string
  indexUuid:   string
  partitionId: uint32
  contextId:   string or absent
  workLimit:   uint64
  body:        map
}

MultiAnswer {
  operation:   the request operation
  indexName:   string
  indexUuid:   string
  partitionId: uint32
  contextId:   string
  workUsed:    uint64
  body:        map
}
```

The node must reject an `open` for another index identity or an ineligible partition with `QUERY_NO_ACTIVE_REPLICA`. The coordinator must verify the sender, request ID, operation, index, partition, and context before it accepts an answer. It must reject a mismatched or malformed answer with `TRANSPORT_DECODE_FAILED`.

The coordinator must reserve `workLimit` units of pattern and phrase work from the remaining cap before dispatch. The node must stop with `SEARCH_WORK_CAP_EXCEEDED` before it exceeds that allowance. The coordinator may reclaim only `workLimit - workUsed` after a valid answer. It must reject `workUsed` above `workLimit`. A close costs zero units.

The coordinator must omit `contextId` on `open` and supply the ID from the answer on every later operation. The node must bind the context to the requesting coordinator, index identity, and partition. It must never substitute current documents for a missing context.

| Operation | Request body | Answer body |
|-----------|--------------|-------------|
| `open` | `params: QueryParams`, `keepAliveMs: uint32`, `fieldMap: Map<string, string>`, `collectStats: boolean` | `analysisStale: boolean` and, when requested, `stats` as below |
| `stats` | `tokens: List<string>` | `docFrequencies: Map<string, uint64>` |
| `search` | `params: QueryParams`, optional `globalStats: MergedStatistics`, optional `facetShardSize: uint32`, optional `after: Anchor` | One [search result](distribution/transport.md#querysearch_result) with `countExact: boolean` |
| `ranks` | `mode: 'fulltext' or 'vector'`, `entries: List<ScoredEntry>` | `preceding: List<uint64>` |
| `fetch` | `ids: List<string>`, optional `fields: List<string>`, `vectors: boolean`, `includeScoreComponents: boolean` | A [fetch result](distribution/transport.md#queryfetch_result) with optional `scoreComponents` per document |
| `close` | An empty map | An empty map |

On `open` the node must check the [analysis generation](distribution/query-routing.md#analysis-generation) and capture the state even for an empty partition. It must issue a fresh context ID and echo the request's index name, identity, and partition on every answer. It must apply the memory and keep-alive limits of [Search Contexts](distribution/query-routing.md#search-contexts) from the time it opens the context. Each successful operation except `close` must restart the keep-alive.

The coordinator must set `collectStats` for every partition that contributes to DFS. Where it is true the node must return [query.stats_result](distribution/transport.md#querystats_result) under `stats` with unsigned 64-bit counts. It must include every token that it needs for scoring in `docFrequencies`. The coordinator must request missing frequencies by token through `stats`. The node must return one count per requested token, including zero. The coordinator must reject a missing frequency or one above the partition's document count with `TRANSPORT_DECODE_FAILED`.

```text
MergedStatistics {
  totalDocuments:      uint64
  docFrequencies:      Map<string, uint64>
  totalFieldLengths:   Map<string, uint64>
  averageFieldLengths: Map<string, float64>
}

Anchor {
  docId:        string
  score:        float64 or absent
  sortValues:   List<value> or absent
  includeEqual: boolean
}
```

The coordinator must send [QueryParams](distribution/transport.md#queryparams) with local field paths, the target's analysis generation and index BM25 setting, and the query vector in place of embedding text. It must use `threshold` for `minScore`. In these messages the node must read boosts, thresholds, similarity floors, oversampling factors, and fusion weights as binary64. The coordinator must send no pins or merged cursor to a partition.

The node must reject a search with `CONFIG_INVALID` if its index settings, generation, filters, or matching rules differ from those of the corresponding leg on `open`. For every operation except `close`, it must check [read eligibility](distribution/replication.md#read-path) as for `query.search` and refuse an ineligible read with `QUERY_NO_ACTIVE_REPLICA`. A node that loses eligibility must accept `close`.

For each leg the coordinator must request enough candidates from each partition to fill the global window even if that partition supplies every hit. It must use offset zero and omit `params.searchAfter`. It must count each partition's matches and aggregations once, regardless of how many batches it requests.

For a keyword seek the coordinator must send `after` with the anchor's ID and either its score or its sort values. It must set `includeEqual` to true if and only if the target index follows the anchor's index in code point order. The node must return hits after that score or sort tuple and ID, including an equal hit exactly when `includeEqual` is true. The seek must affect only the list of page candidates.

For shared scores the coordinator must send `scoring` equal to `dfs` and the complete merged statistics with each keyword search. For per-index DFS it must combine only that index's partitions. The coordinator must translate the common field paths in the totals and averages to local paths before sending them.

The coordinator must request the keyword and vector lists separately under [Distributed Hybrid Search](distribution/query-routing.md#distributed-hybrid-search). It must send the filters on both requests and ask only the keyword search for facets and groups. Each node must preserve the raw scores and sort values that the coordinator needs. The `search` answer must contain exactly the requested partition and omit the inner `contextId`.

Where a group needs a rank outside the candidates that the coordinator holds, it must send the entries with their original scores to each partition of that index through `ranks`. For each entry in request order the node must count the matches of that search leg that precede the entry under [Score Order](algorithms.md#score-order), including the document ID tie-breaker. The coordinator must add one to the sum of those counts to obtain the rank.

The coordinator must fetch each document from its source context in batches of at most 256 IDs. It must route a pin by the [partition assignment](partitioning.md#document-routing) of its index. Where it requests score components, the node must return the keyword hit's `termFrequencies`, `fieldLengths`, and `idf` as maps from strings to numbers. The coordinator must apply highlights and projection to the versions that it fetches. It must treat a missing ranked document as a lost context.

### Failure and Release

Before it accepts a partition's state, the coordinator must follow [replica selection](distribution/query-routing.md#replica-selection) among compatible copies and apply [Partial Results](distribution/query-routing.md#partial-results) with `allowPartialResults` set to false. A deterministic query error must fail the request without a retry.

If the coordinator loses a state, encounters a generation change that requires a retry, or must replace a contributing copy, it must discard the whole merged result and start again once within the original deadline and budget. It must repeat the access and compatibility checks before the retry. On a second failure it must return the applicable [routing error](distribution/query-routing.md#error-codes).

The coordinator must send `close` for every context on success, failure, cancellation, or restart, including contexts in late answers. The node must accept repeated closes and release an abandoned context on expiry, departure of the coordinator, or shutdown. It must reject any other use of a missing context with `SEARCH_CONTEXT_MISSING`.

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
| `MULTI_SEARCH_NOT_READY` | 503 | Only older or unregistered copies can serve a partition. |
