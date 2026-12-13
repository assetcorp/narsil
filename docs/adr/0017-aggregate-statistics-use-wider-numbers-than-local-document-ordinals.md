---
status: accepted
---

# Aggregate statistics use wider numbers than local document ordinals

Each partition uses 32-bit ordinals to identify documents locally. A count across partitions can exceed that range even when each partition can address every document that it holds. Widening each ordinal to 64 bits would double the space for those identifiers, so the engine keeps local ordinals at 32 bits.

The native core uses unsigned 64-bit integers for [merged totals](../../packages/spec/multi-search.md#numeric-ranges), including document counts, document frequencies, and field lengths. The engine calculates averages and scores in double precision.

## Consequences

The [single-index protocol](../../packages/spec/distribution/transport.md#globalstatistics) uses 32-bit document counts and frequencies. The [merged search protocol](../../packages/spec/distribution/multi-search.md#statistics) uses separate messages so that nodes can exchange wider totals without changing the single-index format.

To keep integers exact across languages, the engine rejects any sum above `2^53 - 1` with `SEARCH_TOTAL_OVERFLOW`. This [limit](../../packages/spec/distribution/transport.md#wire-format) applies to each total, so a sum of field lengths can reach it before the document count does.
