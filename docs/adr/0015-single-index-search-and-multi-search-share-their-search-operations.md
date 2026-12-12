---
status: accepted
---

# Single-index search and multi-search share their search operations

If multi-search had a second set of filters, a change to a filter could give callers different matches for the same query. Multi-search will therefore reuse the search operations in the [native search core](../../packages/spec/native-core.md), with the core responsible for ranking across indexes and breaking ties. The portable TypeScript implementation will reuse its single-index operations under the same contract.

## Consequences

Independent search can pass each query to the existing search path. Merged search must share the operations that produce the rankings because a page of results from each index can leave out a hit that belongs on the [merged page](0016-merged-search-ranks-across-indexes-before-pagination.md). The single-index route must keep its existing execution path so that it can skip the work of coordinating several indexes.
