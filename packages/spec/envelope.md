# Narsil Envelope Format Specification (.nrsl)

The `.nrsl` format is Narsil's binary serialisation format and its portable cross-language contract for storing and moving index data. Every conforming implementation, whatever language it is written in, must read every file that another conforming implementation writes, and it must write the same content for the same data, as [conformance.md](conformance.md#same-content) defines it. Two correct writers can produce different bytes, because a MessagePack encoder can choose the width of an integer and two DEFLATE compressors can encode a block differently.

Structure definitions use a language-neutral notation. `List<T>` is an ordered collection of `T`, `Map<K, V>` a mapping from keys to values, and `T or absent` a value that may be missing. Width-tagged names such as `uint32` and `float32` describe exact byte widths on disk and on the wire; each implementation maps them to the types of its language.

---

## File Extension

Files carry the `.nrsl` extension, which matches the magic bytes at the start of every file.

---

## 32-Byte Header (Permanent Contract)

This header never changes. It is the permanent contract across every version of Narsil and every language implementation. Each `.nrsl` file begins with exactly these 32 bytes:

```text
Offset  Size  Type      Field                    Description
------  ----  ----      -----                    -----------
0       4     bytes     magic                    "NRSL" (0x4E 52 53 4C)
4       1     uint8     envelope_format_version  Payload schema version
5       1     uint8     engine_version_major     Narsil major version
6       1     uint8     engine_version_minor     Narsil minor version
7       1     uint8     engine_version_patch     Narsil patch version
8       4     uint32be  payload_length           Payload size in bytes
12      2     uint16be  flags                    Feature flags
14      4     uint32be  checksum                 CRC32 of the payload bytes
18      14    bytes     reserved                 All 0x00 on write
```

### Magic Bytes

The first four bytes must be `0x4E 0x52 0x53 0x4C`, which is ASCII `NRSL`. A reader must reject with `ENVELOPE_INVALID_MAGIC` a file that starts with anything else or that holds fewer than 32 bytes.

### Envelope Format Version

One byte naming the payload schema, starting at 1. It increases on a breaking change to the payload structure, meaning a removed field, a renamed field, or a changed meaning. Adding an optional field needs no increase.

### Engine Version

Three bytes recording the `major.minor.patch` version of the engine that wrote the file. The value is diagnostic and changes nothing about how a reader decodes the payload.

### Payload Length

The byte count of the payload that follows the header. A reader must read exactly that many bytes starting at offset 32. A reader must raise `PERSISTENCE_LOAD_FAILED` for a file that holds fewer than `payload_length` bytes after the header. A writer must reject a payload longer than 4,294,967,295 bytes with `PERSISTENCE_SAVE_FAILED`.

### File Size

A writer must keep every file that it writes, header included, at or below 2,147,483,647 bytes, which is the largest value of a signed 32-bit integer. Node.js reads at most that many bytes of a file in one call, so a larger file that one implementation writes can fail to load in another. A writer must split content that would pass the limit across several files where this specification allows that, and it must otherwise reject the write with `PERSISTENCE_SAVE_FAILED`.

### Checksum

A CRC32 of the payload bytes under the IEEE polynomial; see [CRC32](algorithms.md#crc32). When bit 3 of the flags is 0, this field is `0x00000000` and the reader checks nothing. When bit 3 is 1, the reader must compute the CRC32 over the payload bytes and compare it with this field. A mismatch means the data is corrupt.

### Reserved Bytes

Fourteen bytes held back for later use. A writer must set them to `0x00`, and a reader must ignore them. Candidates for those bytes include encryption key identifiers, partition metadata, creation timestamps, and parent envelope hashes for chain of custody.

---

## Flags

The flags field is 16 bits:

```text
Bit(s)   Meaning
------   -------
0        Compression enabled (0 = raw, 1 = compressed)
1-2      Compression algorithm (00 = none, 01 = gzip, 10 = lz4, 11 = zstd)
3        Checksum present (0 = no CRC32, 1 = CRC32 in bytes 14-17)
4        Encryption enabled (0 = plaintext, 1 = encrypted)
5-15     Reserved (0 on write, ignored on read)
```

### Compression

Bit 0 set to 1 means the payload is compressed, and bits 1 and 2 name the algorithm:

| Bits 1-2 | Algorithm | Support in v1 |
|----------|-----------|---------------|
| `00` | none | not applicable |
| `01` | gzip | required |
| `10` | lz4 | optional |
| `11` | zstd | optional |

Every v1 implementation must support gzip. The lz4 and zstd values are reserved for later use, and a v1 reader that meets either with bit 0 set must reject the file with `ENVELOPE_VERSION_MISMATCH`.

With compression on, `payload_length` counts the compressed bytes. The reader decompresses the payload before it decodes MessagePack.

### Encryption

Bit 4 set to 1 means the payload is encrypted. Version 1 defines no encryption scheme, so a v1 reader that meets an encrypted payload must reject it with `ENVELOPE_VERSION_MISMATCH`.

---

## Payload Format

The payload starts at byte 32 and is encoded as [MessagePack](https://msgpack.org/).

The `envelope_format_version` field in the header fixes the payload schema, and the storage key tells the reader which payload type to expect. Version 4 marks a [keyword segment payload](#keyword-segment-payload), and version 5 marks the [index configuration payload](#index-configuration-payload) that a [snapshot archive](durability.md#snapshot-archive) holds. Version 6 marks a [paged keyword segment payload](#paged-keyword-segment-payload).

A reader must reject with `ENVELOPE_VERSION_MISMATCH` a payload whose `v` matches no version of that payload that this specification defines, as [Version Compatibility Rules](#version-compatibility-rules) require of a newer version.

---

## Index Data

### Field Types

A schema maps each field path to its type name. A type name is a base type followed by its options, each after a colon, as in `string:sortable:pattern`:

| Base type | Options |
|-----------|---------|
| `string`, `string[]` | `sortable`, `pattern`, `partial` |
| `verbatim`, `verbatim[]` | `sortable` |
| `number`, `number[]`, `boolean`, `boolean[]`, `enum`, `enum[]`, `geopoint`, `vector[n]` | none |

An implementation must store and compare a `verbatim` value exactly as written, as one piece of text that it indexes for [pattern search](algorithms.md#pattern-search). A writer must store a field's options in the order of the table, whatever order the caller gives them in. An implementation must raise `SCHEMA_INVALID_TYPE` for an unknown base type, for an option outside its base type's row, and for an option written twice. It must raise that error both when a caller creates an index and wherever it reads a schema, because a reader that skips a field of an unknown type can save the index again without that field's data.

An implementation must raise `SCHEMA_INVALID_TYPE` for a schema that declares more than 65,536 `string` and `string[]` fields, because a posting in a [keyword segment](#keyword-segment-payload) stores its field as a 16-bit number.

An implementation must raise `SCHEMA_INVALID_VECTOR_DIMENSION` when a caller creates an index with a `vector[n]` whose `n` is not a whole number from 1 to 4,096, and wherever it reads a schema whose `n` is not a whole number from 1 to 65,535. A [vector file](#vector-file-payload) of 65,536 vectors of 4,096 dimensions stays inside the [file size](#file-size) limit at every code width, while a writer splits the vector files of a wider field from an [earlier release](durability.md#earlier-layouts) into smaller files.

### Documents

A document is a MessagePack map of field values, which may nest further maps. The engine stores each document as the caller inserted it. The [vector files](#vector-file-payload) of each vector field hold that field's values, so a writer must remove every value that the schema declares as a vector before it stores a document, and a reader must discard any vector value that it finds in a stored document. A null at the path of a vector field is not a vector value, so a writer must store it in the document, and every log replay, checkpoint, and segment merge must carry it unchanged. The field length of a text field in a document is the field's token count after analysis, which is the `|D|` of that field in [Multi-Field Scoring](algorithms.md#multi-field-scoring).

An implementation must raise `DOC_VALIDATION_FAILED` for a document whose ID, field names, or string values hold a surrogate code point, U+D800 to U+DFFF, because RFC 3629 defines UTF-8 only for the code points outside that range. It must raise `SEARCH_INVALID_FILTER` for filter text that holds one as well. In a UTF-16 string, such a code point is a surrogate unit outside a pair, because a pair of surrogate units encodes one code point above U+FFFF.

An implementation must raise `DOC_VALIDATION_FAILED` when a caller writes a document whose MessagePack encoding, vector values included, is longer than 16,777,216 bytes, so that a [keyword segment](#keyword-segment-payload) that holds the document alone stays inside the [file size](#file-size) limit.

An implementation must raise `DOC_VALIDATION_FAILED` for a document whose vector value holds an element that is not a number, or an element whose nearest float32, rounding to nearest with ties to even, is infinite or NaN. A [vector file](#vector-file-payload) stores each element as a float32, so a value such as 1e39, which a float64 holds, can otherwise become an infinite element that makes every distance to that vector infinite or NaN.

An implementation must raise `DOC_VALIDATION_FAILED` for a document ID that is empty or longer than 512 UTF-16 code units, so that every line of a [document export](durability.md#document-export) stays inside the length that a reader must accept.

### Surface Forms

A surface form is the normalised but unstemmed spelling of an indexed token, exactly as the analyser produced it before stemming: lower-cased, possessives stripped, and diacritics handled as the language module requires. Surface forms let the engine answer suggestion and prefix queries with words that a reader recognises while the inverted index stays stemmed.

A writer records a surface only where stemming changed it, so a stored surface always differs from its token. A word that the stemmer left alone is already an index token, so a reader derives its occurrence count on demand by taking the token's total term frequency and subtracting the counts of the stored surfaces that map to it. A token's total term frequency is the sum of the term frequencies of its postings. A reader must skip any entry whose token equals its surface.

The occurrence count of a surface records how often the surface occurred across all indexed text in the segment. The engine drops an entry once its count reaches zero. It uses the counts only to choose between spellings that share an index token, so no score depends on them. A reader resolves a surface's document frequency at read time from the postings of its index token.

A writer stores surface forms only for an index that collects them, while the engine answers suggestion and prefix queries from the raw index terms where a segment holds none.

---

### Keyword Segment Payload

A keyword segment payload holds the documents of one segment of the [segmented checkpoint](durability.md#segmented-checkpoint), together with their keyword index and field indexes as flat arrays, so that a reader can load the segment without analysing its documents again. Its field names are camelCase.

A version 1 keyword segment payload is a MessagePack map:

```text
{
  v:                   uint8                      (1)
  schema:              Map<string, string>
  tombstones:          List<string>               (IDs of documents that this segment removes from older segments)
  documentCount:       uint32
  ids:                 bytes                      (each document ID in UTF-8, in ordinal order)
  idOffsets:           bytes                      (uint32, documentCount + 1 values)
  idOrder:             bytes                      (uint32 per document, the ordinals in ascending ID order)
  documents:           bytes                      (each document as a MessagePack map, in ordinal order)
  documentOffsets:     bytes                      (uint32, documentCount + 1 values)
  fieldNames:          List<string>
  tokens:              bytes                      (each token in UTF-8, in ascending order)
  tokenOffsets:        bytes                      (uint32, one value more than the token count)
  documentFrequencies: bytes                      (uint32 per token)
  postingOffsets:      bytes                      (uint32, one value more than the token count)
  postingDocuments:    bytes                      (uint32 per posting, an ordinal)
  postingFrequencies:  bytes                      (uint16 per posting)
  postingFields:       bytes                      (uint16 per posting, an index into fieldNames)
  positionOffsets:     bytes or nil               (uint32, one value more than the posting count)
  positions:           bytes or nil               (uint32 per position)
  fieldLengths:        List<FieldLengthColumn>
  numeric:             List<ValueColumn>
  sizes:               List<ValueColumn>
  boolean:             List<BooleanColumn>
  enum:                List<EnumColumn>
  geopoint:            List<GeopointColumn>
  pattern:             List<PatternColumn>
  surfaceForms:        SurfaceFormColumn or nil
  partialWords:        PartialWordColumn or nil
  seqNos:              bytes or absent            (uint64 per document, in ordinal order)
  primaryTerms:        bytes or absent            (uint64 per document, in ordinal order)
}

FieldLengthColumn {
  field:   string
  lengths: bytes   (uint32 per document, in ordinal order)
}

ValueColumn {
  field:     string
  documents: bytes   (uint32 per entry, an ordinal)
  values:    bytes   (float64 per entry, in ascending order)
}

BooleanColumn {
  field:          string
  trueDocuments:  bytes   (uint32 per entry, an ordinal)
  falseDocuments: bytes   (uint32 per entry, an ordinal)
}

EnumColumn {
  field:     string
  values:    List<string>
  offsets:   bytes   (uint32, one value more than the value count)
  documents: bytes   (uint32 per entry, an ordinal)
}

GeopointColumn {
  field:      string
  documents:  bytes   (uint32 per entry, an ordinal)
  latitudes:  bytes   (float64 per entry)
  longitudes: bytes   (float64 per entry)
}

PatternColumn {
  field:     string
  documents: bytes   (uint32 per entry, an ordinal, in ascending order)
  runs:      bytes   (uint32 per code point, three code points per run, runs in ascending order)
  offsets:   bytes   (uint32, one value more than the run count)
  postings:  bytes   (uint32 per entry, an ordinal, in ascending order within each run)
}

SurfaceFormColumn {
  text:    bytes   (for each entry, its surface and then its index token, in UTF-8)
  offsets: bytes   (uint32, two values per entry plus one)
  counts:  bytes   (uint32 per entry, its occurrence count)
}

PartialWordColumn {
  fields:     List<string>
  text:       bytes   (each written spelling in UTF-8)
  offsets:    bytes   (uint32, one value more than the entry count)
  tokens:     bytes   (uint32 per entry, an index into tokens)
  counts:     bytes   (uint32 per entry, its occurrence count)
  runs:       bytes   (uint32 per code point, three code points per run, runs in ascending order)
  runOffsets: bytes   (uint32, one value more than the run count)
  runEntries: bytes   (uint32 per member, an entry, in ascending order within each run)
}
```

Every number inside a `bytes` value is little-endian. An ordinal numbers a document of the segment, counting from 0 in the order of `ids`.

An offsets array divides a list into entries, so that entry `i` starts at value `i` and ends before value `i + 1`. Its first value must be 0, its values must never decrease, and its last value must equal the size of the list that it divides, counted in bytes for `ids`, `documents`, `tokens`, and `text`, and in values for every other list.

`tombstones` lists the IDs of the documents that this segment removes from the older segments of its partition. `schema` holds the schema of the segment's documents under the rules of [Field Types](#field-types). `idOrder` lists every ordinal once, in the order that sorts the IDs by code point. `documents` holds each document as [Documents](#documents) defines it, so a writer must leave every vector value out of it.

`tokens` holds each token of the segment once, sorted by code point, which matches the order of their UTF-8 bytes. Entry `t` of `postingOffsets` gives the postings of token `t`, which may name their documents in any order. The postings of one document for one token must be in adjacent entries, so that a reader can add them in the order that [Score Arithmetic](algorithms.md#score-arithmetic) requires. Each posting names one document and one field and gives the token's term frequency in that field. `fieldNames` must hold at most 65,536 names. `documentFrequencies` holds the number of distinct documents among each token's postings. A writer must store a term frequency above 65,535 as 65,535. `positionOffsets` and `positions` are both nil where the index tracks no positions, and entry `p` of `positionOffsets` otherwise gives the positions of posting `p`, which number the token's places inside its field from zero, in ascending order, for [phrase matching](algorithms.md#phrase-search). The positions of a `string[]` field follow [Array Position Gap](algorithms.md#array-position-gap).

Each `FieldLengthColumn` holds, for every document, the field length of one text field as [Documents](#documents) defines it, with 0 for a document that holds no value in the field. `numeric` holds a `ValueColumn` for each `number` and `number[]` field, with one entry for each value of the field in each document. `sizes` holds a `ValueColumn` for each `string`, `verbatim`, and array field, with one entry for each document that holds a value in the field. The value of that entry is the length of the document's array, or 1 for a single string, or 0 for an empty string. Entry `v` of an `EnumColumn`'s `offsets` gives the documents that hold value `v` of its `values`, which must name each value once. Each `PatternColumn` holds the [pattern index](algorithms.md#pattern-index) of one pattern field. Its `documents` lists the documents that hold a value in the field. Entry `r` of its `offsets` gives the postings of run `r`, whose three code points `runs` holds from position `3r`. `surfaceForms` holds the [surface forms](#surface-forms) of the segment, and it is nil where the segment holds none. A writer must list its entries in strictly ascending code point order of their surfaces, with no count of 0, so that two writers produce the same bytes for the same segment. Where a writer combines entries that hold the same surface, it adds their counts and keeps the token of the first entry in input order. A reader must accept the entries in any order, because earlier writers listed them in the order that the analyser found them.

`partialWords` holds the written spellings that [Partial-Word Search](algorithms.md#partial-word-search) matches. A writer must set it to nil only where the schema declares no `partial` field. Its `fields` lists the `partial` fields of the schema in code point order. Each entry gives a written spelling of more than three code points from those fields, the token of that spelling, and the number of times that the spelling occurs in those fields across the segment's documents. The entries must ascend strictly by spelling in code point order and then by token. Entry `r` of `runOffsets` gives the entries whose spelling holds run `r`, whose three code points `runs` holds from position `3r`.

`seqNos` and `primaryTerms` hold the [write record](distribution/replication.md#document-write-record) of each document, the `seqNo` and `primaryTerm` of the entry that last wrote it. A writer must store both only in a segment of a cluster partition copy, and it must leave both out of a segment of a standalone index. A `seqNos` value of 0 means that the document holds no write record, and its `primaryTerms` value must then be 0 too. A reader that finds neither list treats every document of the segment as holding no write record.

Before it serves a query from the segment, a reader must raise `PERSISTENCE_LOAD_FAILED` for a `bytes` value whose length is not a whole number of its values, for an offsets array that breaks the rules above, for any column whose number of values differs from the count that the structure above gives it, and for `ids`, `tokens`, or `text` that is not valid UTF-8. It must raise the same error for an ordinal at or above `documentCount`, for a `postingFields` value at or above the length of `fieldNames`, for an `idOrder` that repeats an ordinal, and for a `documentFrequencies` value that is 0 or larger than its token's posting count. It must raise the same error where the tokens, the IDs taken in `idOrder` order, the runs of a `PatternColumn`, its `documents`, or the postings of one of its runs fail to ascend strictly, where an `EnumColumn` names a value twice, where a `ValueColumn`'s values descend or hold a NaN, where a `GeopointColumn` holds a latitude outside -90 to 90 or a longitude outside -180 to 180, and where exactly one of `positionOffsets` and `positions` is nil. It must raise the same error where a `PartialWordColumn` gives a token at or above the token count, a count of 0, or a `runEntries` value at or above its entry count, and where its entries, its runs, or the members of one of its runs fail to ascend strictly. It must raise the same error where exactly one of `seqNos` and `primaryTerms` is present, and where a `primaryTerms` value is not 0 while its `seqNos` value is 0.

A reader may decode each document when it first reads the document, and it must raise `PERSISTENCE_LOAD_FAILED` where a document's bytes decode to anything other than a map. A node that restores a [snapshot archive](durability.md#snapshot-archive) must decode every document before it serves the index, because the archive can come from outside the node.

---

### Paged Keyword Segment Payload

A paged keyword segment holds the same content as a keyword segment, laid out so that a reader can open it without reading it whole. The header's compression flag must be 0, and its checksum must cover the whole payload, as for every other file of the checkpoint. A reader must raise `PERSISTENCE_LOAD_FAILED` for a paged segment whose compression flag is 1.

```text
payload {
  headLength:   uint32            (the length of head)
  headChecksum: uint32            (the CRC32 of head)
  head:         bytes             (a MessagePack map, PagedSegmentHead)
  sections:     bytes             (each section starts on a 4-byte boundary)
}

PagedSegmentHead {
  v:             uint8            (1)
  schema:        Map<string, string>
  tombstones:    List<string>
  documentCount: uint32
  fieldNames:    List<string>
  sections:      List<Section>
}

Section {
  name:      string
  offset:    uint64   (from the start of the payload)
  length:    uint64
  pageBytes: uint32   (16,384 or 65,536)
  checksums: bytes    (uint32, one CRC32 per page of the section, the last page possibly shorter)
}
```

A writer must give every section of a segment a `pageBytes` of 65,536. A reader must raise `PERSISTENCE_LOAD_FAILED` for any other `pageBytes`.

A reader must raise `PERSISTENCE_LOAD_FAILED` for a section that repeats a name, that overlaps another section, or that ends outside the payload, and for a `checksums` value of the wrong length. It must raise the same error for a `headLength` that ends outside the payload, before it allocates memory for the head.

A segment holds resident sections and paged sections. A reader reads a resident section whole when it opens the segment, and it reads a paged section one page at a time when a search, a fetch, or a removal needs the page.

| Section | Kind | Content |
|---------|------|---------|
| `tokens`, `tokenOffsets`, `documentFrequencies`, `postingOffsets` | resident | As in a keyword segment. |
| `blockLists` | resident | The index of each token whose list holds more than 128 postings, as ascending uint32 values. |
| `blockListOffsets` | resident | uint32, one value more than `blockLists`, the place in `blockSummaries` of each of those lists. |
| `blockSummaries` | resident | One `BlockSummary` per posting block of those lists. |
| `tokenTotals` | paged | One float64 per token, the token's total term frequency. |
| `fieldLengths`, `numeric`, `sizes`, `boolean`, `enum`, `geopoint`, `pattern`, `partialWords` | resident | As in a keyword segment, each encoded as a MessagePack list. |
| `documentBlocks` | resident | One `DocumentBlock` per block of documents. |
| `idSample` | resident | Every 256th ID in ascending ID order, with its position in `idOrder`. |
| `postings` | paged | The postings of each token. |
| `positionOffsets`, `positions` | paged | As in a keyword segment, absent where the index tracks no positions. |
| `documents` | paged | The compressed blocks of documents. |
| `ids`, `idOffsets`, `idOrder` | paged | As in a keyword segment. |
| `removalOffsets`, `removals` | paged | What each document contributes to each token. |
| `surfaceForms` | paged | As in a keyword segment, absent where the segment holds none. |
| `seqNos`, `primaryTerms` | paged | As in a keyword segment, absent in a standalone index. |

```text
BlockSummary {
  postingEnd:            uint32
  maxTermFrequency:      uint16
  minFieldLength:        float64
  maxEntriesPerDocument: uint32
  documentCount:         uint32
}

DocumentBlock {
  firstOrdinal: uint32
  offset:       uint64           (the block's first byte in documents)
  length:       uint32           (the block's compressed length)
  rawLength:    uint32           (the block's length once decompressed)
}
```

Within `postings`, a token's list stores all its ordinals, then all its term frequencies, then all its fields, with the same widths as in a keyword segment, so posting `p` of `postingOffsets` starts its list at byte `8p` of the section. A writer must store a list's postings in ascending order of ordinal, then of field, so a reader must raise `PERSISTENCE_LOAD_FAILED` for a list that descends. Entry `p` of `positionOffsets` gives the positions of posting `p`, counted across the whole segment. A writer must end a posting block at the first document boundary at or after 128 postings. A list of 128 postings or fewer holds no entry in `blockLists`, and a reader treats it as one block. A reader must raise `PERSISTENCE_LOAD_FAILED` where `blockLists` fails to ascend strictly, where it holds a token at or above the token count, and where a listed token's list holds 128 postings or fewer. A block summary describes the postings as written, so it stays a true upper bound after a tombstone removes a document.

`documents` holds runs of documents, each compressed with DEFLATE as RFC 1951 defines. A writer must close a block once it holds at least 65,536 bytes of documents, so one document over that size fills one block. A `rawLength` above 16,842,752 bytes, the largest document plus one block, raises `PERSISTENCE_LOAD_FAILED`, and a reader must compare `rawLength` with that limit before it decompresses, and must stop decompressing at `rawLength` bytes. Postings and positions stay uncompressed.

`removals` holds, for each document, the token and the summed term frequency of every token that the document holds, as two uint32 values per token in ascending token order. A reader uses them to subtract a removed document from a token's counts, so that a removal reads one document's entry and builds no structure across the segment. `removalOffsets` holds uint32 values, `documentCount + 1` of them, and entry `d` gives the entries of document `d`, counted in uint32 values of `removals`. A reader must raise `PERSISTENCE_LOAD_FAILED` for a value that is odd, and for offsets that break the rules of [Keyword Segment Payload](#keyword-segment-payload).

`blockSummaries` and `documentBlocks` hold their structures one after another with no padding, in the order of the fields above, so that a `BlockSummary` fills 22 bytes and a `DocumentBlock` fills 20 bytes. Every number in them is little-endian. `idSample` is a MessagePack list of `[id, position]` pairs, where `position` is the pair's place in `idOrder`. `surfaceForms` holds a `SurfaceFormColumn` as a MessagePack map, and a writer must leave the section out where the segment holds no surface forms.

In a paged segment, `tombstones` must list the ID of every document that the segment replaces or removes in an older segment of its partition, and it may also list an ID that no older segment holds. A reader of a paged segment must apply `tombstones` to the older segments of the partition, and it must read no part of the `ids` section when it opens the segment. A tombstone leaves the documents that its segment holds in place.

### Checks on a paged segment

When it opens a paged segment, a reader must compare the file's length and header checksum with the manifest, must check `headChecksum`, where a mismatch raises `PERSISTENCE_CRC_MISMATCH`, and must check every page of each resident section. It must apply to each resident section the rules that [Keyword Segment Payload](#keyword-segment-payload) sets for that section.

A reader must check a page's checksum the first time it reads the page into its cache, and it must check the page again on any later read from the disk. A mismatch raises `PERSISTENCE_CRC_MISMATCH`. Before it uses a page, a reader must apply the rules that the payload sets for the values on that page. Those rules cover an ordinal at or above `documentCount`, a field at or above the length of `fieldNames`, and an offset that lies outside its list, which raise `PERSISTENCE_LOAD_FAILED`. A reader need not apply a rule across a whole paged section when it opens the segment, as a section that a search never reads holds no value that a search can use.

A reader must check a paged segment in full, against its header checksum and against every rule of the payload, before it merges the segment and before it serves a segment from a [snapshot archive](durability.md#snapshot-archive). The rule that a restore decodes every document still applies to a paged segment.

---

### Vector File Payload

A vector file payload holds at most 65,536 vectors of one vector field, and it is the payload of a vector file of the [segmented checkpoint](durability.md#segmented-checkpoint). Its field names are camelCase.

A version 1 vector file payload is a MessagePack map:

```text
{
  v:         uint8            (1)
  fieldName: string
  dimension: uint16
  docIds:    List<string>     (one per vector, in position order)
  codes:     OSQCodes or nil
  magnitudes: bytes or absent   (float64 per vector, in position order)
  idOffsets: bytes or absent   (uint32, one value more than the vector count, where each entry of docIds starts, counted from the start of the docIds list)
  idOrder:   bytes or absent   (uint32 per vector, the positions in ascending ID order)
  head:      bytes or absent   (a MessagePack map, FileHead)
  vectors:   bytes            (float32 components, dimension * 4 bytes per vector, in position order)
}

FileHead {
  sections: List<Section>
}

OSQCodes {
  bits:     uint8            (8, 4, 2, or 1)
  centroid: List<float32>
  records:  bytes            (one OSQRecord per vector, in position order)
}

OSQRecord = [
  code:       bytes,     (packed as Optimised Scalar Quantisation defines)
  lower:      float32,
  upper:      float32,
  correction: float32,
  sum:        uint32
]
```

A writer must set `codes`, with `bits` matching the mode, for an index that holds a graph under an `osq` mode, and it must write nil for every other index. Each `OSQRecord` holds its `code`, packed as [Optimised Scalar Quantisation (OSQ)](algorithms.md#optimised-scalar-quantisation-osq) defines in `ceiling(dimension * bits / 8)` bytes, followed by 16 bytes of `lower`, `upper`, `correction`, and `sum`. `records` holds the records one after another with no padding between them. Every number inside `vectors` and inside an `OSQRecord` is little-endian. A writer must write `vectors` as the last entry of the map with the compression flag at 0, so that a reader can find vector `i` at `payload_length - (count - i) * dimension * 4` bytes into the payload, where `count` is the length of `docIds`. A reader must raise `PERSISTENCE_LOAD_FAILED` for a vector file whose compression flag is 1.

A writer may put fewer than 65,536 vectors in a file, and it must do so where a full file would pass the [file size](#file-size) limit.

A reader must recalibrate a field that holds a graph under an `osq` mode when any of its vector files has nil `codes`, or when two of them hold different `bits` or `centroid` values.

A writer must store `magnitudes` for a vector field whose `storage` is `disk`. A reader that finds `magnitudes` may take each vector's length from it or compute the length from the vector, while a reader that finds none must compute the lengths from the vectors.

A vector file's `head` lists the sections `docIds`, `idOffsets`, `idOrder`, `records`, `magnitudes`, and `vectors`, each as [Paged Keyword Segment Payload](#paged-keyword-segment-payload) defines a `Section`. `records` takes a `pageBytes` of 16,384, and the others take 65,536. A writer must store `magnitudes`, `idOffsets`, `idOrder`, and `head` for a field whose `storage` is `disk`.

---

### Vector Graph Payload

A vector graph payload holds one part of the graphs of one vector field, and it is the payload of a graph part of the [segmented checkpoint](durability.md#segmented-checkpoint). Part `p` covers up to 16,384 vector numbers from `p * 16384` upwards, which are the numbers that the [manifest](durability.md#manifest) gives the vectors. Its field names are camelCase.

A version 2 vector graph payload is a MessagePack map:

```text
{
  v:         uint8                     (2)
  fieldName: string
  graphs:    List<NumberedHnswGraph>
  head:      bytes or absent           (a MessagePack map, GraphPartHead)
}

GraphPartHead {
  graphs: List<GraphPartLayout>
}

GraphPartLayout {
  entryPoint, maxLayer, m, efConstruction, metric, shuffledBuildCount, calibratedMeanLength   (as in NumberedHnswGraph)
  levels:      Section
  nodeOffsets: bytes     (uint32, one value more than the vectors that the part covers, where each vector's lists start in neighbours)
  neighbours:  Section   (pageBytes 16,384)
}

NumberedHnswGraph {
  entryPoint:         uint32 or nil   (the number of the vector where every search starts)
  maxLayer:           uint8
  m:                  uint16
  efConstruction:     uint16
  metric:             string
  levels:             bytes           (one uint8 per vector that the part covers)
  neighbours:         bytes           (uint32 values, little-endian)
  shuffledBuildCount: uint32          (optional; the vector count at the last shuffled build)
  calibratedMeanLength: float64       (optional; the length of the plain mean that the last calibration took)
}
```

Every part of a field must list the same graphs in the same order, with the same `entryPoint`, `maxLayer`, `m`, `efConstruction`, `metric`, `shuffledBuildCount`, and `calibratedMeanLength` for each graph. In every part but the last, each graph must hold 16,384 bytes of `levels`, and in the last part each graph must hold from 1 to 16,384 bytes. A field that holds a graph must have at least one part. A writer must give each vector a node in at most one graph. A reader must reject parts that break any of these rules with `PERSISTENCE_LOAD_FAILED`.

Byte `i` of `levels` in part `p` describes vector `p * 16384 + i`, and it must hold 0 where the graph has no node for that vector and the node's top layer plus 1 otherwise. A vector whose number lies beyond the last part has no node.

`neighbours` must hold the nodes of the part in number order. For each node it must hold one list per layer, from layer 0 to the node's top layer, and each list is a count followed by that many vector numbers, any of which may lie in another part.

`shuffledBuildCount` is the number of vectors that the graph held when the implementation last built it from every vector in a shuffled order, as [Insertion Order](vector-index.md#insertion-order) requires. A writer must write the field only for a graph that it has built in that way. When a reader finds no `shuffledBuildCount` on a graph, it must treat the graph as one that an earlier release built in the order that its vectors arrived.

`calibratedMeanLength` is the length of the plain mean of the unit vectors that the quantiser of a quantised cosine field last calibrated from, as [Calibration Drift](vector-index.md#calibration-drift) defines. A writer must write it only beside `shuffledBuildCount`, and only for a quantised cosine field. A reader must reject a value that is negative or not finite with `PERSISTENCE_LOAD_FAILED`.

At the largest `m` of 512 and the highest top layer of 32 that [HNSW](algorithms.md#hnsw-hierarchical-navigable-small-world) allows, the lists of one node fill at most 69,765 bytes, so a part of 16,384 vectors holds at most about 1.14 GB and stays inside the [file size](#file-size) limit.

A reader must count the upper-layer lists of each graph across all of its parts, which is the sum of every node's top layer, and it must reject the field with `PERSISTENCE_LOAD_FAILED` when that count passes `4 * n / (m - 1) + 64`, where `n` is the number of nodes in the graph. Each upper-layer list takes `(m + 2) * 4` bytes once a reader loads it into [shared memory](vector-index.md#shared-memory), while the file stores an empty list in 4 bytes, so without this bound a part of a few megabytes can make a reader commit gigabytes. [Layer assignment](algorithms.md#graph-structure) gives a node at most `1 / (m - 1)` upper-layer lists on average, so a graph that the distribution built stays far inside the bound. A reader must reject with `PERSISTENCE_LOAD_FAILED` a graph whose `m` is not a whole number from 2 to 512, and that includes the graph file of an [earlier release](durability.md#earlier-layouts), because engine 0.3.0 accepted an `m` of 1, and the bound above divides by `m - 1`.

A reader must skip a neighbour that is a vector with no node or a node whose top layer lies below the layer of the list. A reader must reject a payload whose `neighbours` ends inside a list with `PERSISTENCE_LOAD_FAILED`. Where `entryPoint` is nil or is a vector with no node, a reader must start every search from a node on the graph's highest layer.

A writer must store `head` for a field whose `storage` is `disk`. A reader that reads a list by position must raise `PERSISTENCE_LOAD_FAILED` for `nodeOffsets` that descend or that end outside `neighbours`, and for a list whose count runs past the node's next offset. The other rules of this payload still apply to each list that the reader reads.

---

### Index Metadata Payload

Each index writes a metadata envelope under the key `<indexName>/meta`. It uses the same 32-byte header with a different payload:

```text
{
  index_name:            string
  schema:                Map<string, string>
  language:              string
  partition_count:       uint32
  document_count:        uint64               (optional; documents in the last completed checkpoint)
  saved_bytes:           uint64               (optional; the saved size of the last completed checkpoint)
  bm25_params:           { k1: float64, b: float64, fields: Map<string, BM25FieldParams> (optional) }
  created_at:            uint64               (milliseconds since the Unix epoch)
  engine_version:        string               (for example "0.1.0")
  vector_fields:         Map<string, VectorFieldMeta>
  embedding:             EmbeddingMeta        (optional)
  surface_forms_enabled: boolean              (optional)
  analysis_revision:     string               (optional; the language module revision)
  array_position_gap:    uint32               (optional; the gap between array items in the stored positions)
  tokenizer:             string               (optional; the registered tokeniser name)
  stop_words:            string               (optional; the registered stop word set name)
  stop_word_list:        List<string>         (optional; the words of a literal stop word set)
  fold_marks:            boolean              (optional; the foldMarks setting, the language default where absent)
  analysis_generation:   uint64               (optional; an absent value means 0)
  pending_analysis:      PendingAnalysis      (optional; a change that has not reached a durable checkpoint)
  partition_limits:      PartitionLimits      (optional)
  default_scoring:       string               (optional; "local", "dfs", or "broadcast")
  track_positions:       boolean              (optional)
  text_storage:          string               (optional; "memory" or "disk", and an absent value means "memory")
  strict:                boolean              (optional)
  return_vectors:        boolean              (optional; whether a read returns vector fields by default, false where absent)
  required:              List<string>         (optional; field paths every document must supply)
  vector_promotion:      VectorPromotionMeta  (optional)
  pattern_value_limit:   uint32               (optional; the most code points a pattern field value may hold)
  index_uuid:            string               (optional; the cluster identity of the index)
  held_partitions:       List<uint32>         (optional; the partitions of the index this copy holds)
  synonyms:              List<SynonymRule>    (optional; the synonym set as the caller wrote it)
  sync:                  SyncMeta             (optional; the device sync setting)
  sync_active:           boolean              (optional; true once a device asks for the published snapshot)
  sync_epoch:            string               (optional; the index epoch, 32 lowercase hexadecimal digits)
  changes:               ChangesMeta          (optional; the change capture setting)
  query_suggestions:     QuerySuggestionsMeta (optional; the popular query suggestions setting)
  banned_queries:        List<string>         (optional; the normalised phrases that the index bans from its suggestions)
  query_suggestions_source: QuerySuggestionsSourceMeta (optional; the marker of a suggestions index)
}

VectorFieldMeta {
  dimension:    uint16
  metric:       string
  quantization: string
}

EmbeddingMeta {
  adapter:    string  (optional; the name the adapter was registered under)
  fields:     Map<string, string or List<string>>
  dimensions: uint32  (optional; the index's embedding length, absent when the index leaves it unset)
}

PartitionLimits {
  max_docs_per_partition: uint32   (optional)
  max_partitions:         uint32   (optional)
  watermark:              float64  (optional)
}

VectorPromotionMeta {
  threshold:        uint32                                                  (optional)
  filter_threshold: float64                                                 (optional; a selectivity ratio between 0 and 1)
  hnsw_config:      { m: uint32, ef_construction: uint32, metric: string }  (optional; each key optional)
  quantization:     string                                                  (optional; "osq8", "osq4", "osq2", "osq1", or "none")
  storage:          string                                                  (optional; "memory" or "disk")
}

SyncMeta {
  enabled:            boolean
  history_max_age_ms: uint64   (optional)
  history_max_bytes:  uint64   (optional)
}

ChangesMeta {
  enabled:            boolean
  previous_document:  boolean  (optional)
  history_max_age_ms: uint64   (optional)
  history_max_bytes:  uint64   (optional)
}

QuerySuggestionsMeta {
  enabled:                  boolean
  fields:                   List<string>
  min_people:               uint32   (optional)
  min_results:              uint32   (optional)
  retention_days:           uint32   (optional)
  max_phrases_per_day:      uint32   (optional)
  max_phrases_per_person:   uint32   (optional)
  max_people_per_day:       uint32   (optional)
  max_groups:               uint32   (optional)
  min_letters:              uint32   (optional)
  max_length:               uint32   (optional)
  max_words:                uint32   (optional)
  max_digits:               uint32   (optional)
  max_merge_phrases:        uint32   (optional)
  merge_memory_bytes:       uint64   (optional)
  save_interval_ms:         uint32   (optional)
  result_checks_per_second: uint32   (optional)
  schedule:                 string   (optional)
  time_zone:                string   (optional)
}

QuerySuggestionsSourceMeta {
  index: string
  group: string
}
```

```text
PendingAnalysis {
  generation:      uint64
  language:        string
  tokenizer:       string          (optional)
  stop_words:      string          (optional)
  stop_word_list:  List<string>    (optional)
  fold_marks:      boolean         (optional)
}
```

`document_count` must equal the total number of documents in the last completed checkpoint. A reader must treat an absent `document_count` as unknown.

`saved_bytes` must equal the [saved size](durability.md#saved-size) of the last completed checkpoint. A reader must treat an absent `saved_bytes` as unknown.

`vector_fields` lists every vector field with its configuration, so the engine knows which vector index files to load without scanning the storage keys. A reader must reject a `quantization` or `storage` value outside its set with `CONFIG_INVALID`, in this payload and in the [index configuration payload](#index-configuration-payload).

The `embedding` block records the index's automatic embedding configuration: the field mappings defined in [Embedding Configuration](adapters.md#embedding-configuration), and the name the embedding adapter was registered under. The block is additive, so a reader that skips it treats the index as having no automatic embedding, which is exactly how every metadata payload written before the block existed behaves. The `adapter` name appears only when the index was created with a named adapter, because an adapter instance holds live resources and cannot be serialised. Recovery uses the name to rebind the adapter from the engine's registry; see [Index Metadata](durability.md#index-metadata).

The `dimensions` field of the `embedding` block, and of `EmbeddingSnapshotConfig` in the [index configuration payload](#index-configuration-payload), records the index's embedding length that [Embedding Configuration](adapters.md#embedding-configuration) defines. A writer includes it whenever the index's configuration sets it, including when it equals the adapter's full length, and leaves it absent when the configuration leaves it unset. A reader that finds it absent uses the adapter's full length, which is how every payload written before the field existed behaves. Recovery, a restore, and a cluster node that loads the index from its metadata check the recorded length against the adapter that they bind, as [Shorter Vectors](adapters.md#shorter-vectors) requires, and raise `EMBEDDING_DIMENSION_MISMATCH` when it lies outside the adapter's range or differs from a mapped vector field. The field is additive, so neither the envelope format version nor the engine's format version changes.

The `surface_forms_enabled` field records whether the index collects surface forms, as described in [Surface Forms](#surface-forms). A writer always includes it, and a reader treats an absent field as off, matching every metadata payload written before the field existed. Recovery reads the value so that the index keeps its setting after a restart.

The `analysis_revision` field records the [revision](adapters.md#revision) of the language module that produced the index's terms. A reader compares it with the revision that the reader's module for that language carries. A difference means the engine no longer analyses text the way the index was built, so the index's terms are stale, and the engine rebuilds them from the documents that the index's segments hold. An engine may answer a text query while that rebuild is outstanding, and it tells the caller the terms are stale when it does, because a term the current analysis produces differently reaches none of the postings that the earlier analysis wrote. When the rebuild runs, whether the engine starts it automatically, and how it reports both the stale terms and the rebuild, are matters for the engine's configuration. The field is additive, and a reader that finds it absent treats the terms as stale too, because an index written before the field existed records nothing about the analysis that built it. A writer must leave the field absent where it knows no revision for the terms that it writes, such as for an index that it restores without the field and has yet to rebuild. Vector data and embeddings are unaffected, because the revision covers text analysis alone.

The `array_position_gap` field records the [array position gap](algorithms.md#array-position-gap) that produced the index's stored positions, and a writer must set it to 100 for the positions that it writes. A reader must treat the terms of an index that holds a `string[]` field and tracks positions as stale where the field is absent or holds any other value, and those terms then follow the rules for a stale `analysis_revision`. A reader must ignore the field for any other index, because such an index stores no position that the gap changes. A writer must leave the field absent where it knows no gap for the positions that it writes, such as for an index that it restores without the field and has yet to rebuild.

The `tokenizer` and `stop_words` fields record the names the index resolved its analysis from, as described in [Analysis Registry](adapters.md#analysis-registry). A writer includes each field only when the index configuration gave a name, because a tokeniser instance and a stop word function are code and no payload carries code. An engine with durability configured refuses an index whose analysis is given as code, as [Analysis Registry](adapters.md#analysis-registry) requires, so an absent field means the index analyses with the language default. An index configured with a literal stop word set persists the words themselves in `stop_word_list`, and a payload carries at most one of `stop_words` and `stop_word_list`. Recovery resolves each name against the engine's analysis registry so that a recovered index analyses text the way the original did; see [Index Metadata](durability.md#index-metadata).

The `fold_marks` field records the `foldMarks` setting of [Folded Matching](algorithms.md#folded-matching). A writer must include it only where the index sets that setting, and a reader must treat an absent field as the default of the index's language, as it must for every payload written before the field existed.

The `analysis_generation` field counts the changes that a caller has made to the index's analysis, and `pending_analysis` holds a change that recovery must finish. [Index Metadata](durability.md#index-metadata) gives the rules for both. A payload carries at most one of `stop_words` and `stop_word_list` inside `pending_analysis`, as it does at the top level.

The `bm25_params` field records the setting that [Parameter Levels](algorithms.md#parameter-levels) defines. An earlier revision of this document declared `k1` and `b` as float32, although every writer stored float64, so a reader must accept a MessagePack float of either width. A reader treats an absent `fields` as an empty map, and a writer must leave `fields` out where the setting holds no field.

The `partition_limits`, `default_scoring`, `track_positions`, `strict`, `return_vectors`, `required`, `vector_promotion`, and `pattern_value_limit` fields record the rest of the index configuration: the partition limits, the scoring mode, position tracking, strict document validation, whether reads return [vector fields](partitioning.md#vector-fields-in-results), the required field paths, the vector promotion settings, and the [pattern value limit](algorithms.md#pattern-search). All eight are additive. A writer includes each field only when the index configuration sets it, and a reader treats an absent field as that option's default, so a recovered index behaves exactly as the original did.

The `index_uuid` field records the identity a cluster assigned the index when it was created, as [Index Metadata](distribution/cluster.md#index-metadata) defines it. A node running in cluster mode writes the value, and a single engine leaves it absent. A rejoining node compares the recovered value with the one the coordinator holds before it adopts the index, so the node never serves a predecessor's documents from an index created again under the same name; see [Joining the Cluster](distribution/cluster.md#joining-the-cluster). The field is additive, and a reader that finds it absent treats the index as belonging to no cluster.

The `held_partitions` field records the partitions of the index this copy holds, so that the node can name what it stored when the controller looks for a partition in `UNASSIGNED`. A node must add a partition to the list when it finishes bootstrapping that partition. It must remove a partition from the list when it deletes that partition's copy. A partition that holds no document must still appear in the list, because a controller reading a document count would treat an empty partition as one the node lost. A node must answer [cluster.partition_stores](distribution/transport.md#clusterpartition_stores) from this field. The field is additive, and a node that finds it absent must answer from the partitions whose document count is above zero, because an index written before the field existed records nothing about what it holds.

The `synonyms` field records the index's [synonym set](algorithms.md#synonyms), with each word as the caller wrote it, so that a reader analyses the words with its language module. A writer must leave the field absent for an index without a set, and a reader must treat an absent field as no set. A reader must reject a stored set that breaks the shape or the limits in [Synonyms](algorithms.md#synonyms) with `CONFIG_INVALID`, as it rejects a stored `quantization` outside its set.

The `sync`, `sync_active`, and `sync_epoch` fields record the index's [device sync](sync.md) state: the setting that [The Sync Setting](sync.md#the-sync-setting) defines, whether a device has asked for the [published snapshot](sync.md#published-snapshot), and the [epoch](sync.md#index-epoch). A reader must treat an absent `sync` as sync off and an absent `sync_active` as false.

The `changes` field records the setting that [The Changes Setting](changes.md#the-changes-setting) defines, and a reader must treat an absent `changes` as change capture off. Device sync and change capture share one epoch, so `sync_epoch` holds the epoch of an index with either one on.

The `query_suggestions` and `banned_queries` fields record the index's [popular query suggestions](query-suggestions.md) setting and ban list, and `query_suggestions_source` marks a [suggestions index](query-suggestions.md#the-suggestions-index) with the index and the group that it serves. A reader must treat an absent `query_suggestions` as the feature off, an absent `banned_queries` as an empty list, and an absent `query_suggestions_source` as an ordinary index, and it must reject any of them with `CONFIG_INVALID` where it breaks [query-suggestions.md](query-suggestions.md).

---

### Index Configuration Payload

An index configuration payload records the configuration of one index, so that the restore operation can create the index from a [snapshot archive](durability.md#snapshot-archive) with the configuration that it had. A writer must set `envelope_format_version` to 5 and must set the checksum flag. Its field names are camelCase.

An implementation must raise `CONFIG_INVALID` when a caller creates an index whose configuration payload is longer than 16,777,216 bytes, the size of the longest document that [Documents](#documents) allows, so that the header of a [document export](durability.md#document-export) stays inside the line length that a reader must accept.

The payload is a MessagePack map:

```text
{
  schema:            Map<string, string>
  language:          string
  analysisRevision:  string                       (optional; the language module revision)
  arrayPositionGap:  uint32                       (optional; the gap between array items in the stored positions)
  tokenizer:         string                       (optional; the registered tokeniser name)
  stopWords:         string                       (optional; the registered stop word set name)
  stopWordList:      List<string>                 (optional; the words of a literal stop word set)
  foldMarks:         boolean                      (optional; the language default where absent)
  analysisGeneration: uint64                      (optional; an absent value means 0)
  bm25:              BM25Params                   (optional; see Parameter Levels in algorithms.md)
  surfaceForms:      boolean                      (a reader treats an absent value as true)
  partitionConfig:   PartitionSnapshotLimits      (optional)
  defaultScoring:    string                       (optional; "local", "dfs", or "broadcast")
  trackPositions:    boolean                      (optional)
  textStorage:       string                       (optional; "memory" or "disk", and an absent value means "memory")
  strict:            boolean                      (optional)
  returnVectors:     boolean                      (optional; whether a read returns vector fields by default, false where absent)
  required:          List<string>                 (optional; field paths every document must supply)
  vectorPromotion:   VectorSnapshotPromotion      (optional)
  patternValueLimit: uint32                       (optional; the most code points a pattern field value may hold)
  synonyms:          List<SynonymRule>            (optional; the synonym set as the caller wrote it)
  embedding:         EmbeddingSnapshotConfig      (optional)
  syncEpoch:         string                       (optional; the index epoch where sync or change capture is on)
  querySuggestions:  QuerySuggestionsSetting      (optional; see The Setting in query-suggestions.md)
  bannedQueries:     List<string>                 (optional; the normalised phrases that the index bans from its suggestions)
  querySuggestionsSource: { index: string, group: string }  (optional; the marker of a suggestions index)
}

PartitionSnapshotLimits {
  maxDocsPerPartition: uint32   (optional)
  maxPartitions:       uint32   (optional)
  watermark:           float64  (optional)
}

VectorSnapshotPromotion {
  threshold:       uint32                                                 (optional)
  filterThreshold: float64                                                (optional; a selectivity ratio between 0 and 1)
  hnswConfig:      { m: uint32, efConstruction: uint32, metric: string }  (optional; each key optional)
  quantization:    string                                                 (optional; "osq8", "osq4", "osq2", "osq1", or "none")
  storage:         string                                                 (optional; "memory" or "disk")
}

EmbeddingSnapshotConfig {
  adapter:    string                                (optional; the name the adapter was registered under)
  fields:     Map<string, string or List<string>>
  dimensions: uint32                                (optional; the index's embedding length, absent when the index leaves it unset)
}
```

A reader must raise `CONFIG_INVALID` for any other value of `text_storage` or `textStorage`. A restore of a configuration that sets `disk` on an engine without filesystem durability raises `CONFIG_INVALID` too.

The rules for `analysis_revision` in the [index metadata payload](#index-metadata-payload) apply to `analysisRevision`, so a writer must record the revision that produced the terms that the envelope holds, or leave the field absent where it knows none. A reader must treat an index restored without one as holding stale terms. The rules for `array_position_gap` apply to `arrayPositionGap` in the same way. Each remaining optional field records one index configuration option, and a writer must leave it absent where the configuration leaves that option unset. A writer must record in `analysisGeneration` the generation that produced the terms that the envelope holds. The payload carries no pending change, so a restored index holds the old settings with the old terms, and a restore abandons any pending change, whose caller receives `ANALYSIS_CHANGE_REPLACED`. The payload holds no `sync` setting and no `changes` setting, so that an index that a caller restores from it serves no feed until the caller turns sync or change capture on, as [The Sync Setting](sync.md#the-sync-setting) and [The Changes Setting](changes.md#the-changes-setting) define.

The `querySuggestions`, `bannedQueries`, and `querySuggestionsSource` fields hold the setting, the ban list, and the marker that [query-suggestions.md](query-suggestions.md) defines, and a writer leaves each one absent where the index has none.

A writer must reject an index whose tokeniser or stop words are code, because a payload can hold a registered name but no code.

A reader must reject an index configuration envelope whose `envelope_format_version` is not 5 with `ENVELOPE_VERSION_MISMATCH`.

---

## Storage Path Convention

A persistence adapter addresses stored bytes by string key:

| Key | Content |
|-----|---------|
| `<indexName>/meta` | Index metadata |
| `<indexName>/manifest` | Checkpoint segment manifest |
| `<indexName>/layout-transition` | An unfinished partition-layout transition |
| `<indexName>/segments/<partitionId>/s<segmentId>` | One checkpoint segment, id zero-padded to 16 digits |
| `<indexName>/segments/vec-<fieldKey>-f<fileId>` | One vector file of one vector field for the whole index, file id zero-padded to 16 digits |
| `<indexName>/segments/vec-<fieldKey>-graph-g<generation>-p<part>` | One graph part of one vector field for the whole index at one generation, part number zero-padded to 16 digits |
| `<indexName>/wal/<partitionId>/<startSeqNo>` | Write-ahead log segment, start sequence number zero-padded to 16 digits |
| `<indexName>/wal/<partitionId>/commit` | Write-ahead log commit marker |
| `<indexName>/history/<partitionId>/<startSeqNo>-<movedAtMs>` | A log segment that a checkpoint moved into [history](sync.md#history), both numbers zero-padded to 16 digits |
| `<indexName>/sync/published` | The [published snapshot](sync.md#published-snapshot) of a synced index |
| `_query-counts/<indexName>/<day>.nrsl` | One day of [query counts](query-suggestions.md#history) on this node |
| `_query-counts/<indexName>/restored/<day>-<n>.nrsl` | One day of query counts that a restore wrote |
| `_query-counts/<indexName>/build.nrsl` | The outcome of the last [suggestions build](query-suggestions.md#building) on a single node |

A key under `_query-counts/` never belongs to an index, because an index name begins with a letter or a digit.

The `<fieldKey>` of a vector field is its path with every `.` replaced by `_`, then a `-`, then the [FNV-1a](algorithms.md#fnv-1a-hash) hash of the path's UTF-8 bytes written in base 36 with lowercase letters, so the field `meta.embedding` takes the key `meta_embedding-` followed by that hash. The hash keeps two paths apart when they differ only in a `.` and a `_`, such as `a.b` and `a_b`. A field path may hold only the letters A to Z and a to z, the digits 0 to 9, `_`, and `.`, and the engine must fail a save with `PERSISTENCE_SAVE_FAILED` for any other path.

A filesystem adapter maps each key to a file path, so an index named `products` produces `data/products/meta`, `data/products/manifest`, and `data/products/segments/0/s0000000000000003`. The segmented keys are defined in [Segmented Checkpoint](durability.md#segmented-checkpoint).

---

## Version Compatibility Rules

These rules take effect at Narsil 1.0, and every implementation must follow them from then on. Before 1.0, each release must open and upgrade the layout of the release before it, as [Earlier Layouts](durability.md#earlier-layouts) defines, and a reader must reject any older layout with `ENVELOPE_VERSION_MISMATCH`.

1. **Keep a deserialiser for every envelope format version ever released.** A v3 deserialiser still handles v1 and v2 payloads by filling in defaults for the fields those versions lack. An old deserialiser is never removed.

2. **Adding an optional field** is a minor version increase, from v1.0 to v1.1. Existing deserialisers ignore fields they do not know, which MessagePack supports directly because it preserves unknown keys.

3. **Removing or renaming a field** is a major version increase, from v1 to v2, and the new deserialiser joins the existing one instead of replacing it.

4. **Newer code reading an older envelope always works.** The newer deserialiser fills in defaults for every field added after the version it is reading.

5. **Older code reading a newer major version must reject the file** with a clear message, such as: 'This data was written by Narsil envelope format vN and requires Narsil >= X.Y.Z. You are running A.B.C.' Use the `ENVELOPE_VERSION_MISMATCH` error code.

6. **A file written by one implementation must be readable by every other**, in either direction, as long as both support the envelope format version named in the header.
