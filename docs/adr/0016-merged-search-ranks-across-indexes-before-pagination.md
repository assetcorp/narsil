---
status: accepted
---

# Merged search ranks across indexes before pagination

A document that misses the first page under local scoring can rank first when the engine scores it across all the indexes. For the default keyword ranking, the engine therefore gathers [BM25 statistics](../../packages/spec/multi-search.md#keyword-statistics) across compatible indexes before it discards candidates by score.

When the scores use different scales, the engine can [rank hits by their positions](../../packages/spec/multi-search.md#rank-and-field-order) in each index. For a search that supports sorting, the caller can also choose a common sort field. When scores or sort values tie, the engine compares document IDs and then index names in Unicode code point order.

## Hybrid search

The engine builds one keyword ranking and one vector ranking across indexes before it [fuses the two rankings](../../packages/spec/multi-search.md#hybrid-search). It combines scores only when both the index and the document ID match. For example, a keyword match for document `42` in `products` and a vector match for document `42` in `articles` remain separate hits.

If the caller requests reranking, the engine reranks one window across all indexes before it selects a page. To continue a hybrid search with a cursor, the caller must set a fixed depth or request reranking.
