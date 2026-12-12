---
status: accepted
---

# Aggregate statistics use wider numbers than local document ordinals

The total across indexes can exceed the range of a 32-bit ordinal even when each partition can address every document it holds. Merged search will keep local ordinals at 32 bits because widening them would double the space that each ordinal takes. The engine will use checked unsigned 64-bit totals for document counts, document frequencies, and field lengths, with double precision for averages and scoring.

## Consequences

The current [global statistics](../../packages/spec/distribution/transport.md#globalstatistics) use 32-bit document counts and frequencies, so the cross-language contract must cover the wider values before nodes exchange them. The engine must reject a total above the [transport limit](../../packages/spec/distribution/transport.md#wire-format) of `2^53 - 1` before an addition can lose precision. That limit applies to each total, so a sum of field lengths can reach it before the document count does.
