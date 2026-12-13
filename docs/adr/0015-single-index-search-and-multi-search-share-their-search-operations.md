---
status: accepted
---

# Single-index search and multi-search share their search operations

If the two search modes used separate filters, a change to one filter could give callers different matches for the same query. Single-index search and multi-search therefore share the search operations in the [native search core](../../packages/spec/native-core.md). The core also ranks hits across indexes and breaks ties. The portable TypeScript engine reuses its single-index operations under the same contract.

## Consequences

For independent search, the engine passes each query to the single-index search path. For merged search, it reuses the operations that score and order the matches because a page from each index can omit a hit that ranks first on the [merged page](0016-merged-search-ranks-across-indexes-before-pagination.md). The single-index route keeps its existing execution path so that it can skip the work of coordinating several indexes.

When a search option changes, the [conformance rules](../../packages/spec/conformance.md#search-feature-parity) require tests of its effect in both multi-search modes.
