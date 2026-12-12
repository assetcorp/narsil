---
status: accepted
---

# Merged search ranks across indexes before pagination

A document that misses the first page under local scoring can lead the results when the engine scores it against all the indexes. For keyword ranking, merged search will therefore gather [BM25 statistics](../../packages/spec/algorithms.md#distributed-bm25) across compatible indexes before any index discards candidates by score. If the indexes use incompatible scoring scales, the caller must choose how to order the hits, for example by rank or by a common sort field.

## Hybrid search

The engine will build one keyword ranking and one vector ranking across compatible indexes, then [fuse them once](../../packages/spec/distribution/query-routing.md#distributed-hybrid-search). Fusion must combine contributions only when both the index and the document ID match. For example, a keyword match for document `42` in `products` and a vector match for document `42` in `articles` must remain separate hits, even when their scores tie.

The engine will apply any reranker to one global window before it selects a page. A single cursor will resume that order, with ties in relevance broken first by document ID and then by index in Unicode code point order.
