# Narsil merged search protocol

A coordinator must use this protocol for [merged search](../multi-search.md#merged-search) on remote partitions and apply the same rules to local partitions.

## Selection

For each try the coordinator must resolve the [serving generation](cluster.md#generation) and read the index identity, partition assignments, analysis generation, and BM25 settings once per target.

It must select one eligible [copy](query-routing.md#replica-selection) per partition on a registered node of specification version 1.7 or a compatible later version.

It must exclude copies whose versions lack support for a requested feature.

It must raise `MULTI_SEARCH_NOT_READY` if it cannot verify the [index identity](cluster.md#indexuuid) or only incompatible or unregistered copies can answer.

Each copy must retain [one state](../partitioning.md#one-state-per-search) from before expansion and statistics collection through both rankings, aggregation, score components, pins, and the last fetch.

Different partitions may capture their states at different times.

A copy must allow writes between messages and release its write locks before it waits for a network reply or calls an adapter.

## Messages

Each `query.multi` request must address one partition through the [node transport](transport.md#transport-messages).

The node must answer with `query.multi_result` on success or `query.multi.error` on failure.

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

On success the node must echo the operation, index name, index identity, and partition with the ID of the context that it opens or uses.

The coordinator must verify the sender, request ID, operation, index, partition, and context of each successful answer.

It must reject a malformed or mismatched answer with `TRANSPORT_DECODE_FAILED`.

The coordinator must reserve `workLimit` units of pattern and phrase work from the remaining request budget before dispatch.

The node must stop with `SEARCH_WORK_CAP_EXCEEDED` before it exceeds the allowance.

The coordinator must reject `workUsed` above `workLimit` and may reclaim only the unused allowance after a valid answer.

Both values must be zero for `close`.

| Operation | Request body | Answer body |
|-----------|--------------|-------------|
| `open` | `params: QueryParams`, `keepAliveMs: uint32`, `fieldMap: Map<string, string>`, `collectStats: boolean` | `analysisStale: boolean` and, when requested, `stats` as below |
| `stats` | `tokens: List<string>` | `docFrequencies: Map<string, uint64>` |
| `search` | `params: QueryParams`, optional `globalStats: MergedStatistics`, optional `facetShardSize: uint32`, optional `after: Anchor` | One [search result](transport.md#querysearch_result) with `countExact: boolean` |
| `ranks` | `mode: 'fulltext' or 'vector'`, `entries: List<ScoredEntry>` | `preceding: List<uint64>` |
| `fetch` | `ids: List<string>`, optional `fields: List<string>`, `vectors: boolean`, `includeScoreComponents: boolean` | A [fetch result](transport.md#queryfetch_result) with optional `scoreComponents` per document |
| `close` | An empty map | An empty map |

## Search contexts

The coordinator must omit `contextId` on `open` and supply the ID from the answer on every later operation.

On `open` the node must check the [analysis generation](query-routing.md#analysis-generation) and capture the partition state even for an empty partition.

It must bind a fresh context ID to the requesting coordinator, index identity, and partition.

For every operation except `close`, the node must check [read eligibility](replication.md#read-path) as for `query.search`.

It must raise `QUERY_NO_ACTIVE_REPLICA` for any ineligible read or an `open` that requests a different index identity.

A node must accept repeated closes from the requesting coordinator even after it loses eligibility.

It must reject any other use of a missing context or a context outside its binding with `SEARCH_CONTEXT_MISSING`.

The node must enforce the memory and keep-alive limits of [Search Contexts](query-routing.md#search-contexts) from the time it opens the context.

Each successful operation except `close` must restart the keep-alive.

## Statistics

The coordinator must set `collectStats` for every partition that contributes to DFS.

On such an `open`, the node must return [query.stats_result](transport.md#querystats_result) under `stats` with unsigned 64-bit counts and a frequency for every token that it needs for scoring.

The coordinator must request missing frequencies through `stats`. The node must return one count per requested token, including zero.

The coordinator must reject a missing count or a frequency above the partition's document count with `TRANSPORT_DECODE_FAILED`.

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

The coordinator must combine all keyword targets for [shared scores](../multi-search.md#keyword-statistics) and only the partitions of the corresponding index for per-index DFS.

For each DFS keyword search it must send `scoring` equal to `dfs` and the complete statistics with field paths translated to local paths.

## Search

The coordinator must send [QueryParams](transport.md#queryparams) with local field paths, the target's analysis generation and index BM25 setting, and the query vector in place of embedding text.

It must use `threshold` for `minScore`. Both nodes must preserve boosts, thresholds, similarity floors, oversampling factors, and fusion weights as binary64.

The node must reject a search with `CONFIG_INVALID` if its index settings, generation, filters, or matching rules differ from those of the corresponding ranking on `open`.

The coordinator must set offset to zero and leave `params.pinned` and `params.searchAfter` absent.

It must request enough candidates from each partition to fill the global window even if that partition supplies every hit.

For a keyword seek the coordinator must send `after` with the anchor's ID and either its score or its sort values.

It must set `includeEqual` to true if and only if the target index follows the anchor's index in code point order.

The node must return hits after that score or sort tuple and ID, including an equal hit exactly when `includeEqual` is true.

The seek must affect only page candidates. The coordinator must count each partition's matches and aggregations once across all batches.

For [hybrid search](../multi-search.md#hybrid-search) the coordinator must request each target's rankings separately with its filters under [Distributed Hybrid Search](query-routing.md#distributed-hybrid-search).

It must use the [merged candidate limits](../multi-search.md#hybrid-search) even when reranking requires more candidates than the page holds.

It must request facets and groups only for the keyword ranking.

The node must return exactly the requested partition with the raw scores and sort values that the coordinator needs.

It must include `countExact` at the top level of the answer body and omit the inner `contextId`.

## Group ranks and document fetches

Under rank order, when the coordinator lacks a group member's rank, it must send the entry with its original score to each partition of that index through `ranks`.

For each entry in request order the node must count the matches of that ranking that precede the entry under [Score Order](../algorithms.md#score-order), including the document ID tie-breaker.

The coordinator must add one to the sum of those counts to obtain the rank.

The coordinator must fetch documents from their source contexts in batches of at most 256 IDs under [Document Routing](../partitioning.md#document-routing), including pins.

Where the coordinator requests score components, the node must return each keyword hit's `termFrequencies`, `fieldLengths`, and `idf` as maps from strings to numbers.

The coordinator must apply highlights and projection to the versions that it fetches and treat a missing ranked document as a lost context.

## Failure and release

Before it accepts a partition's state, the coordinator must follow [replica selection](query-routing.md#replica-selection) among compatible copies with [partial results](query-routing.md#partial-results) disabled.

A deterministic query error must fail the request without a retry.

If the coordinator loses a state, encounters a generation change that requires a retry, or must replace a contributing copy, it must discard the whole answer.

It must repeat the search once, including access and compatibility checks, if the original deadline and budget permit.

On a second failure it must return the applicable [routing error](query-routing.md#error-codes).

The coordinator must send `close` for every context on success, failure, cancellation, or restart, including contexts in late answers.

The node must release abandoned contexts on expiry, departure of the coordinator, or shutdown.
