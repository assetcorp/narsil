# Narsil Replication Specification

This document defines the replication protocol for a distributed cluster. It covers the replication log format, the sync protocol for a new or recovering node, failover, write durability, and in-sync replica tracking.

Structure definitions use a language-neutral notation. `List<T>` is an ordered collection of `T`, `Map<K, V>` a mapping from keys to values, `T or absent` a value that may be missing, and width-tagged names such as `uint64` describe the value range. Every value takes the smallest encoding that [Wire Format](transport.md#wire-format) defines, because the [checksum](#checksum) covers the encoded bytes.

---

## Replication Model

Each partition has exactly one primary node that accepts writes, and zero or more replica nodes that receive replicated operations from it. The primary is the serialisation point for a partition: it assigns the sequence numbers and fixes the order every replica applies.

### Write Path

```text
1. A client sends a mutation, whether an insert, an update, or a
   remove, to any node.
2. The receiving node routes the document to its partition with
   fnv1a(docId) modulo partitionCount.
3. The receiving node reads the allocation table to find that
   partition's primary.
4. When the receiving node is the primary:
   a. It applies the mutation locally.
   b. It generates the embeddings, when the index configures them,
      computing each one once.
   c. It writes the operation to the replication log.
   d. It sends the log entry over the node transport to every
      replica in the in-sync set, and to every replica whose
      admission it has asked the controller to confirm.
   e. It waits for each of those replicas to acknowledge.
   f. When a replica in the in-sync set fails to acknowledge:
        it finds the active controller with
          getLeaseHolder('_narsil/controller')
        it sends a replication.insync_remove message to the
          controller over the node transport
        it waits for the controller's replication.insync_confirm
   g. When a replica whose admission is pending fails to
      acknowledge, it abandons that admission.
   h. It checks that it still holds primary authority for the
      partition under the entry's primaryTerm.
   i. It raises the partition's commit point to the entry's seqNo.
   j. It acknowledges the write to the client.
5. When the receiving node is not the primary, it forwards the
   mutation to the primary over the node transport, and the primary
   takes over from step 4.
```

A primary appends no entry under a term until it has started that term on every copy in the in-sync set, as [Starting a Term](#starting-a-term) defines.

A primary must refuse every write for a partition in `INITIALISING` with `PARTITION_NOT_PRIMARY`, setting `state` to `INITIALISING` in the error's details, before it applies the write or appends an entry, because the controller may restart that partition as an empty copy, as [No Eligible Replica](#no-eligible-replica) defines. Where a table that the primary watches gives that state, the primary must read the table from the cluster coordinator before it refuses, so that it accepts the write where the partition is `ACTIVE` and the watch event is late.

A node forwarding many mutations to one primary should send them in a single `replication.forward_batch` message, and the primary then answers one outcome per mutation; see [transport.md](transport.md#replicationforward_batch).

### Rollback of a Failed Write

A primary must never leave a locally applied mutation visible when the write fails before it can be acknowledged. That covers a failure while forwarding to in-sync replicas, a failure while removing a failed replica from the in-sync set, and a failure while checking that the node still holds primary authority for the partition.

A primary that has already applied an insert locally must remove that document before it returns the failure. A primary that has already applied a remove locally must restore the document that was visible before, again before it returns the failure.

The log is append-only, so a primary that has already appended the entry must not remove it. It must append a compensating entry before it returns the failure, because a replica catching up through the [Sync Protocol](#sync-protocol) receives every appended entry whether or not the primary acknowledged the write.

| Rolled-back entry | Compensating entry |
|-------------------|--------------------|
| `INDEX` over a document that existed before | `INDEX` carrying that earlier document |
| `INDEX` of a document that did not exist | `DELETE` |
| `DELETE` | `INDEX` carrying the removed document |

A primary must append the compensating entry under the same `primaryTerm` as the entry it compensates. Where the rollback runs because that term is no longer current, the primary must abandon the compensating entry, because a new primary owns the log from the newer term onwards.

A primary rolling back a batch must compensate every entry it appended for that batch, in the reverse of the order it appended them.

When the rollback itself fails, which covers a failed local restore and a failed compensating append alike, the primary must still refuse to acknowledge the write. It reports `REPLICATION_ROLLBACK_FAILED` with enough context to identify both the original write failure and the rollback failure, except where that failure also fails the copy, in which case [Copy Failure](#copy-failure) governs the answer. An implementation may then mark the local partition unhealthy or take it out of service; the partition must not carry on serving reads that could expose the unacknowledged mutation.

A compensating entry is an ordinary replicated entry. Before a primary treats a rollback as complete, every replica in the in-sync set must either acknowledge the compensating entry or leave the set through the controller's compare-and-set on the allocation table, as the [Removal Flow](#removal-flow) defines. The primary sends each in-sync replica the failed write's entries together with their compensating entries, in log order, so that a replica that never received a failed entry applies both and ends up holding what the primary holds.

A primary answers the client with a definite refusal only once the rollback is complete. Where the rollback is still incomplete when `replicationTimeout` has passed since the write failed, the primary answers `REPLICATION_OUTCOME_UNKNOWN`, because a replica can still hold the failed write. A primary that abandons the compensating entry because its term is no longer current answers `REPLICATION_OUTCOME_UNKNOWN` too, because the new primary may hold the entry.

While a rollback is incomplete, the partition takes no new writes. The primary keeps the partition's write queue held, and it retries the rollback with backoff, giving each try at most `replicationTimeout`, so that no later write is ordered after an entry whose outcome is still open. Writes to other partitions carry on.

A client that receives `REPLICATION_OUTCOME_UNKNOWN` cannot tell whether the write took effect, so it should read the document before it retries. A node that forwarded the write must not retry it on the client's behalf, except where the reason is `term_ended`, which a primary gives where its term ended or its copy failed. The node may then send an insert to the new primary and settle the outcome against the copy that the new primary holds, and it may send an update or a remove again as [Retry After an Ended Term](#retry-after-an-ended-term) defines.

### Retry After an Ended Term

A primary that answers `REPLICATION_OUTCOME_UNKNOWN` with the reason `term_ended` for an update or a remove must tell the node that forwarded the write which entries it appended, through the `abandonedWrite` of its reply; see [transport.md](transport.md#replicationforward). The failed entry E is the entry whose `seqNo` and `primaryTerm` `abandonedWrite` carries, and its compensating entry C is the entry whose `seqNo` `compensationSeqNo` carries. C shares E's `primaryTerm`. `previousSeqNo` and `previousPrimaryTerm` give the document's [write record](#document-write-record) from before E. The primary must leave `abandonedWrite` out where the document held no write record before E or where it appended no C.

Once the allocation table names a newer primary for the partition, the forwarding node may send the update or the remove to that primary again, carrying the numbers from `abandonedWrite` as its condition. The new primary decides the resend inside the partition's write queue, so that no other write to the partition comes between its check and its apply:

1. Where it holds E but not C, it acknowledges the write without applying it again, because its copy holds the write.
2. Where it holds both E and C and the document's write record equals C, or holds neither and the record equals the previous record, it applies the write, because no other write has touched the document since the old primary's attempt.
3. Otherwise it refuses with `REPLICATION_WRITE_CONFLICT`, because another write has touched the document since that attempt, unless the rule for a chained resend below allows the write.

A chained resend follows, in the same `replication.forward_batch`, an earlier resend on the same document that the primary applied. The primary must apply a chained resend where all three of these conditions hold:

- Its `ifSeqNo` and `ifPrimaryTerm` equal the `abandonedSeqNo` and `abandonedPrimaryTerm` of the earlier resend.
- The primary holds both E and C of the chained resend, or it holds neither of them.
- The document's write record equals the entry that the primary appended for the earlier resend, which shows that no other write touched the document in between.

A forwarding node must send the resends on one document in the order of the original operations and in one message, as far as the limits of [replication.forward_batch](transport.md#replicationforward_batch) allow.

A copy holds the entry numbered `s` under term `t` where `s` is at or below the highest `seqNo` that the copy holds and its [term history](#term-history) gives term `t` for `s`. The new primary decides from its term history and from that highest `seqNo` alone, and it never scans its log, because a log that a restart reopened retains no entry below its persisted position. Holding C implies holding E, because C follows E in the same term. Where the term history no longer covers E's `seqNo`, or where the document holds no write record, the new primary answers `REPLICATION_OUTCOME_UNKNOWN`.

A forwarding node uses `abandonedWrite` for this resend alone, and it must never pass `abandonedWrite` to the client. Where a reply carries no `abandonedWrite`, the forwarding node passes `REPLICATION_OUTCOME_UNKNOWN` to the client.

### Starting a Term

A node that becomes primary under a new term must send [replication.term_start](transport.md#replicationterm_start) to every other copy in the in-sync set as soon as it learns that it leads the term, and before it appends the term's first entry, so that a copy whose log diverged leaves the in-sync set even when the partition receives no writes. The primary holds the partition's write queue until every copy has answered or has left the in-sync set, and it bounds that hold by its `replicationTimeout`.

A replica decides the message inside the partition's write queue. It records the term as accepted, and from then on it must never append an entry under an earlier term, including a compensating entry from a term that it led itself. It then answers with [replication.term_start_ack](transport.md#replicationterm_start_ack), which carries its highest `seqNo` and the term that its [term history](#term-history) gives for it.

The primary decides each copy from that answer:

1. Where both numbers equal the primary's, the copy is in step and stays in the in-sync set.
2. Where the copy's highest `seqNo` is below the primary's, and the primary's term history gives the same term for that `seqNo`, the copy lacks entries at the end of the same history. The primary sends it those entries in a `replication.entry_batch`, and the copy stays in the in-sync set once it acknowledges them.
3. Otherwise, the primary asks the controller to remove the copy from the in-sync set, as the [Removal Flow](#removal-flow) defines. This covers a copy whose term history disagrees at its highest `seqNo`, and a copy whose highest `seqNo` is above the primary's, because that copy holds entries of an earlier term that the new primary lacks.

The primary also removes a copy that does not answer within its `replicationTimeout`, and one that refuses the message. A node from before this message sends no reply to it, so during a rolling upgrade the primary removes that copy once the timeout passes, and the copy rejoins through the [Sync Protocol](#sync-protocol). A removed copy whose term history disagrees receives a snapshot there, as [Choosing the Tier](#choosing-the-tier) defines.

Comparing the highest `seqNo` and its term is enough, because [Log Matching](#log-matching) guards every append: where two copies give the same term for one `seqNo`, they hold the same entries up to it. A port must keep both rules together, because either one alone lets a copy that diverged stay in the in-sync set.

### Handing Over the Lead

Before the controller writes a table that moves the lead of a partition to another copy, the current primary must stop deciding writes and bring that copy to its highest `seqNo`, so that the old primary holds no entry that the new primary lacks. The controller hands over the lead wherever the allocator moves the primary of an `ACTIVE` partition from a node that is registered to a replica in the in-sync set, which covers a move that balances primaries across nodes and a move off a draining node. A failover, in which the controller promotes a replica because the primary's node left, has no primary that could hand anything over, so [Starting a Term](#starting-a-term) decides it alone.

```text
1. The controller sends cluster.lead_handoff with block to the
   current primary, with the primary's current primaryTerm and the
   replica that is to lead.
2. The primary decides the block inside the partition's write queue,
   so that every write that it accepted earlier has finished first,
   whether the primary acknowledged that write or rolled it back.
3. The primary sends replication.term_start under its current term
   to the replica, and it applies rules 1 and 2 of Starting a Term to
   the answer, so that the replica holds the primary's highest seqNo.
4. The primary answers the controller with that seqNo and the term
   that its term history gives for it. From then on, the primary holds
   the write queue, so that every later write waits behind the
   handover.
5. The controller writes the table that moves the lead with
   compareAndSet, as it writes every table.
6. The primary releases the write queue once its allocation table
   gives another primary or a higher primaryTerm for the partition.
   It then refuses each write that waited with PARTITION_NOT_PRIMARY,
   so that the node that forwarded the write sends it to the new
   primary.
```

A write waits in the queue during the handover, because a forwarding node retries `PARTITION_NOT_PRIMARY` only once the table changes, as [transport.md](transport.md#replication-messages) defines, so a refusal during a handover that the controller gives up can fail the write. Seven rules keep the handover safe through faults:

- The primary must refuse a `block` with `ALLOCATION_FAILED` where its allocation table no longer gives it the lead under the request's `primaryTerm`, where the replica is outside its in-sync set, and where the replica's answer fails or falls under rule 3 of Starting a Term. A refused handover leaves the in-sync set as it was, because a handover changes no membership.
- The primary must bound each handover by its `replicationTimeout`, counted from the moment that it takes the write queue. Once a `lift` arrives, the primary releases the queue and goes on deciding writes under its current term. Once that time passes, the primary must first read the allocation table from the cluster coordinator, because the event that the table changed can reach its watch late, and it goes on deciding writes only where that table gives it the lead under its current term. Where the read fails, the primary keeps holding the queue and reads again. A controller that stops after a `block` therefore delays writes by `replicationTimeout` at most while the cluster coordinator answers, and the next controller computes the allocation again.
- The controller must wait for the answer to a `block` for half of `replicationTimeout` at most, so that the primary holds the queue for the other half while the compareAndSet completes. Where the primary refuses the `block`, or where its answer fails to arrive in that time, the controller sends `lift`, and it writes the table with the lead on the current primary under the current `primaryTerm`, with the replica back among the replicas and in the in-sync set.
- A node from before this message sends no reply to it, so the controller leaves the lead on that node when it balances primaries, and a rolling upgrade can move no lead for balance until the primary's node is upgraded.
- A draining node has to give up every lead that it holds, so where the handover of a draining primary fails, the controller moves the lead without a handover, as [draining](cluster.md#draining) defines. The new primary's term start then decides the old primary's copy by rule 3 of Starting a Term.
- A `block` with the term and the replica of the handover that the primary holds extends that hold by `replicationTimeout` and answers with the same `seqNo`, because no entry passes the held queue. The primary must refuse with `ALLOCATION_FAILED` a `block` for another replica while it holds a handover.
- Where the compareAndSet completes after the primary has read a table that still gives it the lead, the primary can append entries under its old term that the new primary lacks. The new primary's term start then removes the old primary's copy by rule 3 of Starting a Term. That removal loses no acknowledged write, because the old primary acknowledges an entry only once every copy in its in-sync set holds it, and the new primary belongs to that set.

### Read Path

The primary and each in-sync replica of an `ACTIVE` partition can serve reads. The coordinator picks one of those copies per partition for each query; see [Replica Selection](query-routing.md#replica-selection).

A node must refuse a read with `QUERY_NO_ACTIVE_REPLICA` in three cases:

- It receives a `query.search`, a `query.stats`, a `query.count` that does not set `everyCopy`, a `query.list`, a `query.suggest`, a `query.preflight`, or a `query.fetch` without a `contextId`, and the request includes a partition in `INITIALISING`.
- It receives one of those requests for a partition where another node is the primary and this node is a replica outside the in-sync set, because that copy can lack acknowledged writes.
- It receives a `sync.read`, a `cluster.backup_partition`, a `cluster.reshard_start`, or a `cluster.reshard_cutover` whose `action` is `block`, for a partition in `INITIALISING`.

Where a table that the node watches gives one of those cases, the node must read the table from the cluster coordinator before it refuses, so that it answers where the watch event is late. It must refuse where that read fails.

---

## Replication Log

The replication log is an append-only, per-partition log of mutation operations. The primary writes to it for every mutation and forwards the entries to the replicas.

### Log Entry Format

Each entry is serialised as MessagePack:

```text
ReplicationLogEntry {
  seqNo:            uint64                 (increases monotonically within a partition)
  primaryTerm:      uint64                 (increases on primary failover)
  operation:        'INDEX' or 'DELETE'
  partitionId:      uint32
  indexName:        string
  documentId:       string
  document:         bytes or absent        (MessagePack document, present for INDEX)
  previousDocument: bytes, nil, or absent  (the document before the write, where the index records it)
  checksum:         uint32                 (CRC32 of the content fields)
}
```

#### seqNo

A counter scoped to a single partition and assigned by the primary. The first operation on a partition carries `seqNo` 1. Sequence numbers never reset, not even after failover, and a new primary continues from the highest `seqNo` held in the in-sync set.

Sequence numbers are per partition, so no ordering holds between partitions.

#### primaryTerm

A counter that increases each time a partition elects a new primary. It works as a fencing token: a replica rejects an entry whose `primaryTerm` is below its current term, which stops a primary that was partitioned away from the cluster, and still believes it holds authority, from writing stale data.

The controller increases the term during failover and writes it to the cluster coordinator.

#### operation

An `INDEX` entry inserts or updates a document. Its `document` field holds the full transformed document body, computed embeddings included, and a replica applies it by indexing that document into its local partition. The primary materialises every update into a full `INDEX` entry before it enters the log, so a replica always receives a complete document.

A `DELETE` entry removes a document. Its `document` field is absent, and a replica applies it by removing the document from its local partition.

There is no `UPDATE` operation. The primary resolves a partial update into a full `INDEX` entry, which keeps replicas simple: every entry they receive is self-contained and depends on no earlier entry.

#### document

For an `INDEX` entry, this is the complete document body serialised as MessagePack, with every field, whether text, numeric, boolean, enum, or geopoint, and every computed vector embedding. A replica decodes and indexes it without running the embedding adapter or any other transformation.

For a `DELETE` entry, the field is absent.

#### previousDocument

The primary of an index with `previousDocument` on must write this key into every entry, as [Previous Document](../changes.md#previous-document) defines. The key holds the complete body of the document that the entry replaces or removes, serialised as `document` is, or nil where the partition held no document under that ID. The primary of any other index must leave the key absent.

#### checksum

The checksum covers the content fields, which are every field except `checksum` itself. For an entry without the `previousDocument` key, an implementation encodes those fields as a MessagePack array of seven items in exactly this order:

```text
[seqNo, primaryTerm, operation, partitionId, indexName, documentId, document]
```

For an entry that holds the `previousDocument` key, the array has that field as its eighth item, and a nil value takes the MessagePack nil:

```text
[seqNo, primaryTerm, operation, partitionId, indexName, documentId, document, previousDocument]
```

The implementation computes CRC32 with the IEEE polynomial over the resulting bytes. The positional array form and that field order are the contract. The checksum input is a MessagePack array, not the keyed map that stores and transmits the entry, so every language derives identical bytes and an identical checksum for the same entry.

This logical checksum differs from the write-ahead log frame checksum in [Record Frame](../durability.md#record-frame). The frame checksum covers the framed payload bytes on disk, and this one covers the content fields and travels with the entry between nodes.

Adding, removing, or reordering a content field changes these bytes and the checksum, so it is a breaking format change that must raise the log framing version. The eighth item is such a change, so a segment that holds an entry with the `previousDocument` key has log framing version 2, as [Segment Header](../durability.md#segment-header) defines. A replica verifies the checksum before it applies an entry, and recovery recomputes it while reading a segment. A mismatch means corruption and must be reported as an error; recovery raises `PERSISTENCE_WAL_CORRUPT`.

### Document Write Record

Every copy of a cluster partition, the primary and each replica alike, keeps for each document that it holds the `seqNo` and `primaryTerm` of the entry that last wrote the document, which is the document's write record. A copy sets the record whenever it applies an `INDEX` entry, whether it appended the entry as the primary, received it as a replica, applied it during a [sync](#sync-protocol), or replayed it from its write-ahead log, and it drops the record together with the document when it applies a `DELETE` entry. A copy that loads a [keyword segment](../envelope.md#keyword-segment-payload), from its checkpoint or from a snapshot that a sync sends, takes each document's record from that segment, and a document that the segment stores with no record holds none until an entry writes it again.

A standalone index, which runs outside a cluster, keeps no write record, and it writes none to the segments that it saves.

### Term History

Every copy of a cluster partition keeps a term history, which lists, for each primary term under which the copy holds entries, that term together with the first `seqNo` that the copy holds under it, in ascending order. The history gives the entry numbered `s` the term of the last listed term whose first `seqNo` is at or below `s`.

A copy appends to its history when it applies an entry of a term above the last listed term. A copy that discards its entries above `s`, as a replica does when it resyncs with a new primary, must drop every listed term whose first `seqNo` is above `s`. A copy that restores a snapshot replaces its history with the history that the snapshot carries. The [manifest](../durability.md#manifest) persists the history, and recovery extends it from the records that it replays.

A copy may drop a listed term once the term after it starts at or below both the oldest `seqNo` that its replication log retains and the `lastSeqNo` of its checkpoint, so that the history stays as long as the failovers that the retained log and the checkpoint span. The history then covers no `seqNo` below the first listed term's first `seqNo`, and a [retry after an ended term](#retry-after-an-ended-term) that asks about such an entry receives `REPLICATION_OUTCOME_UNKNOWN`.

### Log Matching

A replica that appends an entry at the `seqNo` after its highest must first check that its term history gives the entry's `previousPrimaryTerm` for its highest `seqNo`, or 0 where it holds no entry, and it must refuse the message with `REPLICATION_ENTRY_INVALID` where the two differ. The primary then removes the copy from the in-sync set, as the [Removal Flow](#removal-flow) defines, and the copy rejoins through the [Sync Protocol](#sync-protocol), where its disagreeing term history gives it a snapshot. A replica skips the check where the message carries no `previousPrimaryTerm`, and where it seeds an empty log from the entry after a completed sync.

Only the primary of a term appends entries under that term, and each primary appends a `seqNo` once, so one `seqNo` and one term identify one entry. Because every copy appends only where the copy's highest entry carries the term that the primary gives for that `seqNo`, two copies that give the same term for one `seqNo` hold the same entries up to it. Raft's log matching rule rests on the same argument.

---

## Log Retention

The replication log is bounded so that memory use stays bounded. Once the log passes its capacity, the oldest entries are discarded.

```text
ReplicationConfig {
  logRetentionBytes: uint64  (default 268435456, which is 256 MB)
}
```

The 256 MB default per partition gives most workloads enough headroom to cover a rolling update. A document with a 1536-dimension embedding produces a log entry of roughly 10 to 12 KB, so 256 MB holds somewhere between 22,000 and 26,000 operations.

Size the retention against your write throughput and the longest replica outage you expect to survive without a full snapshot:

```text
retentionBytes >= writeRateBytesPerSec * maxOfflineSeconds
```

The retention mechanism is implementation-defined. A circular buffer, an append-only file with periodic truncation, and an in-memory ring buffer that overflows to disk all satisfy the contract. Whatever the mechanism, it must look up entries by `seqNo` efficiently, because the recovery protocol asks for every entry from a given sequence number onward.

---

## Sync Protocol

A replica that needs to catch up with the primary, whether it is a new node, a node returning after downtime, or a node newly assigned the partition, runs the sync protocol against the primary.

A replica must send `replication.sync_request` again once it has applied the sync so that the primary records its new position, and that request must carry the `syncSession` that the primary sent with the sync, as [Catch-Up Feed](#catch-up-feed) defines.

### Two-Tier Recovery

The primary picks the tier, based on whether its log still covers the replica's gap.

#### Tier 1: Incremental Catch-Up

The fast path runs when the primary's log still holds every entry the replica missed:

```text
1. The replica connects to the primary over the node transport.
2. The replica sends { lastSeqNo, lastPrimaryTerm }.
3. The primary checks whether its log holds entries from
   lastSeqNo + 1 onward.
4. When it does:
   a. The primary streams every log entry from lastSeqNo + 1 to
      the current head, in batches.
   b. The replica applies each entry to its local partition.
   c. The replica reports its new position in a second
      replication.sync_request.
   d. Once caught up, the replica moves to steady-state
      replication and receives new entries as they are written.
```

#### Tier 2: Full Snapshot

The fallback runs when the primary's log no longer holds what the replica needs, because retention truncated past the replica's `lastSeqNo`:

```text
1. The replica connects to the primary and sends
   { lastSeqNo, lastPrimaryTerm }.
2. The primary finds that its log does not cover the gap.
3. The primary starts a snapshot transfer:
   a. It writes the snapshot archive of the partition, as
      Snapshot Archive in durability.md defines.
   b. It prepends a replication snapshot header:
        ReplicationSnapshotHeader {
          lastSeqNo:   uint64   (the lastSeqNo that the archive's
                                 manifest records for the partition)
          primaryTerm: uint64
          partitionId: uint32
          indexName:   string
          checksum:    uint32   (CRC32 of the archive bytes)
        }
   c. It streams the archive to the replica over the node
      transport.
4. The replica verifies the checksum, then applies the archive
   to its copy of the partition.
5. The primary streams the log entries that arrived during the
   transfer, from the header's lastSeqNo + 1 to the current head.
6. The replica applies those entries.
7. The replica moves to steady-state replication.
```

### Choosing the Tier

The replica reports its state and the primary decides:

```text
when replica.lastSeqNo = 0 and primaryLog has discarded no entry:
  use tier 1, incremental
when primaryLog holds an entry at replica.lastSeqNo
     and that entry's primaryTerm equals replica.lastPrimaryTerm:
  use tier 1, incremental
otherwise:
  use tier 2, full snapshot
```

A replica must report in `lastPrimaryTerm` the `primaryTerm` of the entry at its `lastSeqNo`, and the `primaryTerm` of a `ReplicationSnapshotHeader` must hold the `primaryTerm` of the entry at the header's `lastSeqNo`, so that a replica whose log took another history from that point receives a snapshot.

### Partition State During Recovery

A primary bootstraps its copy while the partition is in `INITIALISING`, whereas a replica can also bootstrap outside the in-sync set of an `ACTIVE` partition. Neither copy serves reads, as [Read Path](#read-path) defines, so the coordinator sends a query to an eligible copy. The primary starts serving reads once the controller moves the partition to `ACTIVE`, whereas a replica starts once the controller admits it to the in-sync set.

---

## In-Sync Replica Tracking

The in-sync set records which replicas are fully caught up with the primary. Only a replica in that set is eligible for promotion during failover. The controller stores a different list in the same field while a partition is `UNASSIGNED`, which [No Eligible Replica](#no-eligible-replica) describes.

A replica joins the in-sync set once it has applied every entry up to the partition's commit point. The commit point is the highest sequence number the primary has acknowledged to a client. The primary holds the commit point, and the controller stores a floor on it in the partition assignment, raising that floor whenever it admits a replica and never lowering it.

A replica leaves the in-sync set when the primary detects it has failed, whether by a timeout on a forwarded entry or by a lost connection. The primary then asks the controller to remove it.

A primary sends each entry only to the copies that the primary's assignment for the entry's term lists in the in-sync set, together with the replicas whose admission it has asked the controller to confirm, and it leaves out every copy whose removal it has asked for under that term. It counts an acknowledgement only from a copy that it sent the entry to. A copy that the primary removed comes back only through the [Catch-Up Feed](#catch-up-feed) and an admission that the controller confirms, so an assignment that the primary read before the removal and that still lists the copy in the in-sync set never brings it back.

A replica that reads an `ACTIVE` assignment naming it outside the in-sync set must run the sync protocol against the primary. The primary feeds it from there through the [Catch-Up Feed](#catch-up-feed), and asks the controller to admit it once it has caught up. Once that sync finishes, the replica must start no other sync for as long as every assignment that it reads lists the `primary` and `primaryTerm` that it synced from and lists the replica in `replicas` but not in the in-sync set. A second sync opens a new session, so the primary sends no admission request for the replica, as the [Catch-Up Feed](#catch-up-feed) defines. A replica that no assignment lists in the in-sync set 10,000 ms after its sync finishes must run the sync protocol again, because the primary can abandon an admission.

### Finding the Controller

The primary calls `getLeaseHolder('_narsil/controller')` on the cluster coordinator, which returns the `nodeId` of the active controller. The primary looks that node's `address` up in its cached node registry, kept current by the node watch, and sends the removal request over the node transport.

### Removal Flow

```text
1. The primary forwards a log entry to replica R.
2. Replica R fails to acknowledge within the replication timeout.
3. The primary finds the active controller with
   getLeaseHolder('_narsil/controller').
4. The primary sends a replication.insync_remove message to the
   controller over the node transport:
     { indexName, partitionId, replicaNodeId, primaryTerm }
5. The controller checks that primaryTerm matches the current term
   in the allocation table, which stops a stale primary from
   removing replicas.
6. The controller updates the assignment's inSyncSet in the cluster
   coordinator with a compare-and-set.
7. The controller replies with replication.insync_confirm:
     { indexName, partitionId, accepted: true }
8. The primary resumes the write path at step 4h.
```

A controller that rejects the request, because the `primaryTerm` is stale, replies with `accepted: false`. The primary must then refuse to acknowledge the write, and it should reread the allocation table for the current primary assignment, because another node may have taken over.

The write reaches the client only after the controller confirms the in-sync set update. That guarantees every acknowledged write exists on every replica in the current in-sync set.

The in-sync set is stored in the cluster coordinator as the `inSyncSet` field of a partition assignment; see [Allocation Table](cluster.md#allocation-table). The controller updates it atomically with a compare-and-set on the allocation table.

### Copy Failure

A node must fail its copy of a partition when the copy cannot apply an entry, including an entry whose `seqNo` does not follow the copy's last `seqNo`, and when it cannot write the partition's write-ahead log. Failing a copy affects that partition alone, and the node's other partitions keep serving.

A node whose failed copy is a replica must ask the controller to remove the copy from the in-sync set, as the [Removal Flow](#removal-flow) defines. It must then delete its index, its write-ahead log and its replication log for the partition, and bootstrap the partition as an empty copy, as [Sync Protocol](#sync-protocol) defines. An empty copy sends `lastSeqNo` 0 and `lastPrimaryTerm` 0 in its `replication.sync_request`.

A node whose failed copy is the primary must refuse every write for the partition and ask the controller to fail the partition over. It must answer `REPLICATION_OUTCOME_UNKNOWN` with the reason `term_ended` where its write-ahead log or its replication log may hold the write's entry and the rollback of that write is incomplete, because a reload can recover the entry. It must answer `PARTITION_NOT_PRIMARY` for every other write, so that this code always means that the write did not take effect. The controller must then act as [Failover](#failover) defines for a lost primary: it promotes an in-sync replica, or it follows [No Eligible Replica](#no-eligible-replica) where none remains. Once the node holds a replica of the partition, it follows the rule for a failed replica.

### Catch-Up Feed

A primary must send every assigned replica outside the in-sync set the entries that replica lacks, because a replica that receives nothing between writes never reaches the commit point.

The primary keeps one applied position for each such replica. It takes that position from the replica's `replication.sync_request`, and it raises the position whenever the replica acknowledges a batch.

A `replication.sync_request` reporting a position below the recorded one opens a fresh sync session, so the primary must lower the recorded position to the reported one, and must discard every acknowledgement still in flight from before that request. A primary that kept the higher position instead would count entries the replica no longer holds, and a failover to that replica would then lose acknowledged writes.

The transport keeps no order between two requests, so a report from a sync that the replica has since abandoned can reach the primary after the request that opened the next one. The primary must therefore keep one current sync session for each replica of each partition that it leads. For each `replication.sync_request` that carries no `syncSession`, the primary opens a new session under a fresh identifier that no other session of that primary can share, such as a random UUID, makes it the replica's current session, and sends it in every `replication.sync_entries` batch and in `replication.snapshot_start`. The primary records the position of a request that carries a `syncSession` only where that session is the replica's current one, and it refuses any other such request with `REPLICATION_SYNC_FAILED` and leaves the recorded position and the current session as they stand. A replica that receives that refusal opens a new sync. A primary that took a new term holds no session from the term before, so it refuses every report from a sync of the earlier term in the same way.

A request that opens a sync can itself arrive after a later one, so its position only starts the feed. The primary may count a position toward admission only where the replica confirmed it in its current session, through a request that carries that session or through the acknowledgement of a `replication.entry_batch`, because [Log Matching](#log-matching) makes such an acknowledgement prove every entry below it. A replica must discard the answer to any sync request other than the last one that it sent for the partition.

The primary sends the entries above the recorded position in sequence-number order, and it may group contiguous entries into one `replication.entry_batch` message. It must bound the bytes it holds in flight across every partition it leads, so that a replica rejoining an idle cluster cannot exhaust the primary's memory.

The primary asks the controller to admit a replica once that replica's recorded position reaches the end of the primary's log; see [replication.insync_add](transport.md#replicationinsync_add). The controller admits it only when the position is at or above the stored commit point, and only when the request carries the partition's current [inSyncVersion](cluster.md#insyncversion). A primary whose request the controller refuses for a changed `inSyncVersion` reads the allocation table again and asks again where the replica still qualifies. The primary sends each request, retries included, only once the replica has acknowledged an entry at its recorded position in a send that the primary started after it read the `inSyncVersion` that the request carries. A replica can leave `replicas`, drop its copy, and return between two reads of the table, and only an acknowledgement sent after the read shows that the copy still holds that position. A caught-up replica receives the newest entry in the primary's log again for this purpose, and it acknowledges an entry that it already holds without applying it twice. That covers a resent entry whose `seqNo` falls below the oldest entry that the replica's log retains, where the `seqNo` is at or below the highest `seqNo` that the copy holds, the entry's checksum is valid, and the replica's [term history](#term-history) gives the entry's term for that `seqNo`, because the copy then holds the entry. A replica whose term history no longer covers that `seqNo` refuses the entry, and the primary treats it as a replica whose recorded position falls below the oldest entry that the primary retains. Where the log retains no entry at that position, the primary sends the replica a [cluster.partition_stores](transport.md#clusterpartition_stores) request after the read in its place. It sends the admission request only where the answer lists the partition under the index's `indexUuid` and the replica has opened no new sync session since it confirmed that position. A node that drops its copy takes the partition off that list, and it can build a new copy only through a sync with the primary, which opens a new session. The primary reads the replica's registration before it sends the proof and carries that registration's `startedAt` in the request. A replica whose recorded position is 0 needs no acknowledgement, because the partition holds no acknowledged write.

A replica whose recorded position falls below the oldest entry the primary retains must leave the feed and run the [Sync Protocol](#sync-protocol) again, because the primary can no longer send it what it lacks.

---

## Write Durability

Every write replicates to every in-sync replica before it is acknowledged, and that is not configurable. The primary sends each entry to every replica in the in-sync set, and to every replica whose admission it has asked the controller to confirm, and it must wait for all of them. Every other assigned replica receives that entry through the [Catch-Up Feed](#catch-up-feed) instead, so no assigned replica misses an entry and no lagging replica holds a write up. The primary raises the partition's commit point to the entry's `seqNo` once it acknowledges the write.

A replica must append each entry that it receives to its write-ahead log and make the entry durable under its [durability mode](../durability.md#durability-modes) before it acknowledges the entry.

A primary may group contiguous entries for one partition into a single `replication.entry_batch` message, and the replica's one acknowledgement of the batch's last entry then covers every entry in it. A primary must send each partition's entries in sequence-number order, whichever message carries them.

A replica that fails during replication is removed from the in-sync set through the controller, and the primary then acknowledges. The write is durable on every remaining in-sync replica. A replica that fails while its admission is pending must be outside the set before the primary acknowledges the write, because the controller can still accept that admission after the failure. The primary therefore waits for the controller's answer to the admission, and where the controller admitted the replica, it removes the replica as the [Removal Flow](#removal-flow) defines before it acknowledges. Where no answer arrives within its `replicationTimeout`, the primary treats the write as it treats a removal that failed. An admission whose answer never arrives stays pending, so the primary keeps sending that replica every entry until it settles the admission by removing the replica as the Removal Flow defines. That removal raises the partition's `inSyncVersion`, so the controller refuses the request still in flight. A replica that fails a write while such an admission is pending is removed in the same way before the primary acknowledges the write.

### Waiting for Active Replicas

Before a write starts, the primary can check that a minimum number of copies are alive. `waitForActiveReplicas` configures that check, and its default of 1 means only the primary itself must be active.

```text
ReplicationConfig {
  waitForActiveReplicas: uint8  (default 1)
}
```

Setting it to 2 makes the primary reject writes whenever fewer than two copies, the primary and one replica, are alive. That buys a stronger durability guarantee at the cost of write availability during a partial failure.

The setting gates the write before it starts and changes nothing about replication itself, which always goes to every in-sync replica.

---

## Failover

When a partition's primary fails, the controller promotes a replica.

```text
1. The failed node's lease expires in the cluster coordinator, or
   the node deregisters itself.
2. A node_left event fires.
3. The controller reads the in-sync set of every partition the
   failed node was primary for.
4. For each affected partition:
   a. The controller picks a new primary from the in-sync set.
   b. It prefers, in order, a candidate outside removingReplicas,
      then a candidate that has reported no storage errors, then a
      candidate that previously held the primary role, and breaks
      any remaining tie arbitrarily.
      Sequence numbers play no part, because in-sync membership
      already proves every candidate holds every acknowledged
      operation.
   c. Where the failed primary is no longer registered, the
      controller asks the chosen candidate which partitions of the
      index it holds, over cluster.partition_stores, before it
      writes the table. It promotes the candidate only when the
      answer comes from that node, names the partition, and
      carries the indexUuid that the coordinator holds. Otherwise
      it moves the partition to UNASSIGNED as No Eligible Replica
      describes, with the failed primary and the in-sync set in
      lastHolders.
   d. The controller increases the primaryTerm.
   e. The controller writes the updated allocation table and
      in-sync set to the cluster coordinator.
5. Every node observes the allocation change:
   a. The new primary starts accepting writes.
   b. The other replicas connect to it for replication.
   c. A returning old primary sees the higher primaryTerm, demotes
      itself to replica, and syncs from the new primary.
```

The check in step 4c covers a candidate that lost its disk while its registration lease was still running. Such a node stays in the in-sync set and in the coordinator's node list until that lease expires, so membership alone can promote an empty copy over the only node that holds the data.

### No Eligible Replica

An empty in-sync set at the moment the primary fails, because every replica had already been removed, moves the partition to `UNASSIGNED`. It then serves neither reads nor writes until a node holding persisted data for that partition rejoins and the controller makes it primary, or the data is rebuilt from the system of record. A primary that gave the partition up through [Copy Failure](#copy-failure) as its last copy must reload the partition from its checkpoint and write-ahead log before it lists the partition in `cluster.partition_stores`, and where that reload fails, it must leave the partition out of the answer and report a typed error giving the index and the partition, so that the partition stays `UNASSIGNED`.

The controller records the partition's last holders as it moves the partition so that it can recognise a returning node as one of them:

```text
1. The controller writes the failed primary and the replicas that
   were in the in-sync set into lastHolders, and it moves the
   partition to UNASSIGNED.
2. A node named in lastHolders registers with the cluster
   coordinator again.
3. The controller asks that node which partitions of the index it
   holds, over cluster.partition_stores.
4. The controller promotes the node when the answer names the
   partition and carries the indexUuid the coordinator holds:
   a. It sets primary to that node and leaves lastHolders as it
      stands, so a promotion that fails leaves the other holders
      on record.
   b. It raises the primaryTerm.
   c. It moves the partition to INITIALISING, and the node reports
      cluster.bootstrap_complete against the copy that it holds.
5. The controller clears lastHolders as it moves the partition to
   ACTIVE.
6. The promoted primary numbers its first new entry one above
   the greater of the highest seqNo that its log recovered and
   the commitPoint the controller stored, so it reuses no
   seqNo its copy already holds.
```

The controller counts a `cluster.partition_stores` answer only when its `sourceId` is the node that the controller asked, because another node can take over a registered address after a restart. It writes a promotion only while the allocation table holds the version and the `indexUuid` that it read before asking, and it asks again after any other write, because an answer about a dropped index of the same name says nothing about the current one.

The controller promotes only a node that lastHolders names, because a copy the list omits can be missing acknowledged writes. It records why the partition stays `UNASSIGNED` in [unassignedReason](cluster.md#unassignedreason) each time it asks, so an operator can tell whether the partition is waiting for a node to return or no node can restore it. The cluster keeps no copy of the partition when none of those nodes returns, so set `replicationFactor` high enough that the case stays unlikely in production.

A partition whose primary fails while the partition is in `INITIALISING` and `lastHolders` is absent has never reached `ACTIVE`, so it holds no acknowledged write. The controller records no `lastHolders` for it. It raises the `primaryTerm` and gives the primary to another eligible node as an empty copy in `INITIALISING`, as at index creation.

### Fencing a Stale Primary

The `primaryTerm` keeps a primary that lost its lease from corrupting a partition:

- A primary cut off from the network cannot renew its lease, and the controller promotes a new primary with a higher `primaryTerm`.
- The old primary that comes back and tries to replicate entries is rejected by the replicas, because its `primaryTerm` is stale.
- The old primary then reads the higher `primaryTerm` from the allocation table, demotes itself, and syncs from the new primary.
- A primary must refuse every write with `PARTITION_NOT_PRIMARY` once its node lease TTL, less a margin for clock drift, has passed since it sent the last lease renewal that the cluster coordinator accepted, because the controller may already have promoted another copy, and no replica sees a write that the primary refuses from its copy.

---

## Embedding Handling

The primary computes every embedding once and replicates it inside the document body, so a replica never runs the embedding adapter.

```text
1. The primary receives an insert against an index that configures
   embeddings.
2. The primary runs the embedding adapter to produce the vectors.
3. The resulting document, embeddings included, enters the
   replication log as an INDEX entry.
4. Each replica receives that entry with the vectors already
   computed.
5. Each replica indexes the document, vectors included, without
   calling the embedding adapter.
```

Only a primary needs access to the embedding adapter, so a replica runs with no embedding infrastructure at all.

---

## Error Codes

| Code | Raised when |
|------|-------------|
| `REPLICATION_LOG_FULL` | The log has reached its retention limit and the write cannot be buffered. |
| `REPLICATION_ENTRY_CORRUPT` | A received log entry failed its CRC32 checksum. |
| `REPLICATION_SNAPSHOT_CORRUPT` | A received snapshot failed its CRC32 checksum. |
| `REPLICATION_TERM_MISMATCH` | A replica received an entry carrying a stale primaryTerm. |
| `REPLICATION_SYNC_FAILED` | The sync protocol, incremental or snapshot, failed to finish. |
| `REPLICATION_ROLLBACK_FAILED` | A primary-local mutation failed before acknowledgement and the rollback failed too. |
| `REPLICATION_OUTCOME_UNKNOWN` | The write may or may not have taken effect, because it failed after the primary applied it and the primary could not confirm within `replicationTimeout` that every in-sync copy dropped it, because the primary's copy failed while one of its logs may hold the write, or because the node that forwarded it lost its connection to the primary after sending it or stopped waiting for its answer. Its details carry `reason`, which is `term_ended` where the primary abandoned the write because its term ended or its copy failed, `rollback_open` where the rollback was still incomplete, `lease_lapsed` where the primary's registration lease lapsed before it acknowledged a write that it had applied, `forward_interrupted` where the node that forwarded an update or a remove lost its connection to the primary after it sent the write, and `forward_window_ended` where the node that forwarded the write stopped waiting for its answer once the 30,000 ms window of [Transport Messages](transport.md#transport-messages) closed. |
| `REPLICATION_WRITE_CONFLICT` | A new primary refused an update or a remove that a node sent again after the earlier primary's term ended, because another write touched the document after the earlier primary's attempt, as [Retry After an Ended Term](#retry-after-an-ended-term) defines. The write did not take effect. |
| `REPLICATION_ENTRY_INVALID` | A received entry is malformed, out of order, or not addressed to the receiving replica. |
| `REPLICATION_INSYNC_REMOVAL_FAILED` | The primary could not remove a failed replica from the in-sync set while it still held its term, because no controller was reachable or the controller rejected the request. A primary whose term has moved reports `PARTITION_NOT_PRIMARY` instead. |
| `PARTITION_NOT_PRIMARY` | A write reached a node that is not the primary for the target partition, or it reached the primary of a partition in `INITIALISING`. |
| `PARTITION_UNASSIGNED` | The target partition has no primary, because every copy was lost. |
| `INSUFFICIENT_REPLICAS` | The `waitForActiveReplicas` check failed. |
