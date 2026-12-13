# Narsil

Narsil is a distributed full-text search engine. Its on-disk format and its wire protocol both carry across languages. This glossary fixes the vocabulary for the areas where one idea has collected several names.

`packages/spec` holds the cross-language contract, and it takes precedence over this file. Where the two disagree, follow the spec and correct this file.

## Replication

Use these terms when you write about cluster replication.

**Assigned replica**:
An assigned replica is a node whose identifier appears in a partition assignment's replica list. It keeps that role whether or not it currently holds every entry.
_Avoid_: follower, secondary

**In-sync set**:
The in-sync set holds the assigned replicas that have acknowledged every entry up to the commit point. The primary waits for every member before it acknowledges a write, and during failover the controller promotes a member alone. Even so, the primary sends entries to every assigned replica, whether or not that replica belongs to the set. The set empties as a partition reaches `UNASSIGNED`, and the `lastHolders` field then carries the nodes that still hold a copy.
_Avoid_: ISR, replica set, active set

**Last holders**:
The last holders are the nodes that still hold a copy of a partition no node serves, which the controller writes into the assignment's `lastHolders` field as it moves the partition to `UNASSIGNED`. The controller asks each of them which partitions their copy holds once they register again, and it gives the partition back to the first that answers with the data under the index identity the coordinator holds. The record survives a promotion and clears once the partition reaches `ACTIVE`, so a promoted node that fails part way through leaves the other holders on record.
_Avoid_: survivors, stale holders, previous owners

**Catching up**:
A catching-up replica is an assigned replica outside the in-sync set that is still receiving entries towards admission.
_Avoid_: repairing, recovering, stale, lagging

**Commit point**:
The commit point is the highest sequence number the primary has acknowledged to a client for a partition, so every replica in the in-sync set holds every entry up to it.
_Avoid_: high watermark, global checkpoint, durability point, committed sequence

**Local log end**:
The local log end is the highest sequence number a node has appended to its replication log. The value belongs to that node alone.
_Avoid_: committed sequence, commit point

**Admit**:
The primary admits a replica by asking the controller to place it in the in-sync set. The primary sends the opposite request, a removal, when a replica falls behind.
_Avoid_: readmit, rejoin, add, promote

**Bootstrap**:
A bootstrap is a partition's first move out of `INITIALISING` on a node that has newly been assigned it. A replica that has fallen behind returns to the in-sync set by admission instead.
_Avoid_: sync, recovery, initialisation

**Primary term**:
The primary term is a number that rises with each new tenure as primary of a partition. The controller rejects a request carrying a term below the current one, which fences a primary that another node has since replaced.
_Avoid_: epoch, generation, leader term

## Multi-search

**Multi-search**:
With [multi-search](docs/multi-search.md), a caller can submit one or more queries in a single request. Narsil returns a separate answer for each query by default, or one page if the caller chooses merged search.
_Avoid_: federated search, which can mean either form

**Independent search**:
An independent search gives the caller a separate result or error for each query in request order. Several queries can search the same index.
_Avoid_: parallel search, batch mode

**Merged search**:
A merged search gives the caller one ordered result set across distinct indexes. The index and document ID together identify a hit, so two indexes can each contribute a document with the same ID.
_Avoid_: union search, hybrid search

## Pattern search

Use these terms when you write about finding text inside field values.

**Pattern search**:
A pattern search is a test of a field's whole stored value against literal text, a wildcard pattern, or a regular expression in the syntax that Narsil defines. The engine includes a document only where its value matches, so it ranks the results the same way with or without a pattern search.
_Avoid_: wildcard search, grep search, substring search

**Pattern field**:
A pattern field is a verbatim field, or a text field whose type includes the `pattern` option. The engine applies pattern search to pattern fields alone, so it raises an error for a pattern search on any other field.
_Avoid_: marked field, pattern-enabled field

**Verbatim field**:
A verbatim field is a field whose value the engine stores and compares exactly as written, as one piece of text. The engine can test a verbatim field with a pattern search or an exact comparison, but it searches only text fields for keywords.
_Avoid_: wildcard field, keyword field, raw field

**Partial-word search**:
A partial-word search is a keyword search in which the engine matches a query word against the inside of longer indexed words, so it returns documents that contain `waterproof` for the query `proof`. The engine ranks a partial-word match below a match on the whole word.
_Avoid_: infix search, substring search

## Index lifecycle

Use these terms when you write about opening and closing indexes.

**Open index**:
An open index holds its search structures in memory and answers reads and writes from them.
_Avoid_: loaded, resident, warm, active

**Closed index**:
A closed index keeps its documents on disk and none of its search structures in memory. The engine reopens it before it answers the next request that names it.
_Avoid_: frozen, unloaded, suspended, dormant

**Reopen**:
The engine reopens a closed index by loading it from disk, either when a request names it or when a caller asks for it ahead of traffic.
_Avoid_: restore, revive, warm up

**Idle**:
An index is idle once the configured idle timeout passes with no read or write naming it.
_Avoid_: cold, inactive, dormant

**Eviction**:
The engine evicts by closing the least recently used open index so that the configured limits hold. An evicted index is a closed index.
_Avoid_: unload, purge, expire

## Worker copies

Use these terms when you write about an index that answers queries in parallel.

**Worker copy**:
A worker copy is a complete copy of an index that an implementation holds apart from the main copy so that it can answer several queries at once. An implementation with one execution path holds none.
_Avoid_: replica, worker replica, worker thread

**Scaled out**:
A scaled-out index is one whose implementation currently holds worker copies of it.
_Avoid_: promoted, replicated, parallelised

**Scaled in**:
The implementation holds a scaled-in index as its main copy alone, whether the index never gained copies or gave them up while idle.
_Avoid_: demoted, unpromoted

**Segment**:
A segment is a self-contained, read-only part of an index built from one batch of documents. The implementation searches every segment for a query and merges their answers. A merge combines several segments into one so that later queries search fewer of them.
_Avoid_: chunk, shard, piece

**Promotion**:
Promotion keeps the meaning the spec gives it: the moment a vector field passes its threshold and moves from exact comparison to the graph. This glossary reserves the word for that transition alone.
_Avoid_: promoted, promotion, for anything to do with worker copies

**Optimised scalar quantization (OSQ)**:
OSQ is the quantization that Elastic named and that Lucene implements, and Narsil applies it at every code size. The index centres each vector on its centroid and quantizes it over an interval that it fits to that vector alone. A mode name carries the bits per dimension, so `osq8`, `osq4`, `osq2`, and `osq1` are one family, and Elastic's BBQ is the 1-bit case.
_Avoid_: SQ8, scalar quantization, binary quantization, BBQ

**Native search core**:
The native search core is the C library that Narsil shares across languages for keyword, vector, and hybrid search. It includes the operations that filter, rank, group, and page the hits.
_Avoid_: C engine, native engine, native module, and 'the addon' for the core itself

**Search backend**:
The search backend is the vector search that a thread uses, either the native search core or the WebAssembly search. A browser always uses the WebAssembly search, while any other runtime uses it only where that runtime cannot load the native search core.
_Avoid_: engine, driver, kernel, for the choice between the two searches

**Request thread**:
A request thread is a worker that receives requests from clients and answers a query on an index whose copy it holds, while the main thread receives every write and every query on an index that holds no copies.
_Avoid_: door, HTTP thread, front thread, server thread
