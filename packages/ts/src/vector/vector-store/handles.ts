import {
  UNPLACED_FLAG_CHUNK_ORDINALS,
  VECTOR_SCRATCH_SLOTS,
  VECTOR_STORE_INITIAL_CAPACITY,
} from '#platform/vector-core-host'
import { VECTOR_MEMORY_LIMITS } from '#platform/vector-memory-limits'
import type { OsqBits } from '../osq/quantize'
import { createFixedBuffer, createGrowableBuffer, type GrowableBuffer } from '../shared-buffers/growable'
import { blockBuffer, computeVectorBlockLayout, type VectorBlockHandle, type VectorBlockLayout } from './blocks'
import { computeCodeBlockLayout, type VectorCodeBlockLayout } from './code-blocks'

export const STORE_SLOTS = 0
export const STORE_LIVE_COUNT = 1
export const STORE_BLOCK_COUNT = 2
export const STORE_CALIBRATED = 3
export const STORE_CODE_COUNT = 4
export const STORE_DOC_ID_BYTES = 5
export const STORE_CODE_BLOCK_COUNT = 6
export const STORE_CALIBRATION_GENERATION = 7
export const STORE_RELEASED_VECTORS_TO_DISK = 8
export const STORE_UNPLACED_COUNT = 9
export const STORE_REMOVED_COUNT = 10
export const STORE_ORDINAL_LAYOUT_GENERATION = 11
export const STORE_WRITE_SEQUENCE_INT64 = 6
const STORE_HEADER_WORDS = 16
const FIRST_WRITE_SEQUENCE = 1n
const SEQUENCE_BYTES = 8

export const IN_MEMORY = -1

export function resetStoreHeader(header: Int32Array): void {
  Atomics.store(header, STORE_SLOTS, 0)
  Atomics.store(header, STORE_RELEASED_VECTORS_TO_DISK, 0)
  Atomics.store(header, STORE_LIVE_COUNT, 0)
  Atomics.store(header, STORE_CODE_COUNT, 0)
  Atomics.store(header, STORE_CALIBRATED, 0)
  Atomics.add(header, STORE_CALIBRATION_GENERATION, 1)
  Atomics.add(header, STORE_ORDINAL_LAYOUT_GENERATION, 1)
}

/**
 * A thread opens these handles so that it can read one field's vectors,
 * codes, and document ids in place. They name the blocks holding the vectors,
 * the blocks holding the code records, the side tables that hold one entry
 * per ordinal, and the checkpoint files that hold the vectors of the
 * ordinals a field on disk has released from memory.
 *
 * The main thread appends ordinals, and because the tables grow in place, a
 * thread that opened the handles once goes on reading the current state.
 * Adding a block, releasing one, or adding a file is a structural change, so
 * the main thread bumps the layout revision and sends the handles again.
 *
 * @internal
 */
export interface SharedVectorStoreHandles {
  /** Every vector of the field has this many components. */
  dimension: number
  /** The field holds at most this many vectors, deleted ones included, which is the number its per-vector tables reserve room for. */
  maxOrdinals: number
  /** Each level of a document code holds this many bits, and null where the field keeps no codes. */
  codeBits: OsqBits | null
  /** Every float block of the field follows this layout. */
  layout: VectorBlockLayout
  /** Every code block of the field follows this layout, and null where the field keeps no codes. */
  codeLayout: VectorCodeBlockLayout | null
  /** The main thread raises this on every structural change, so a thread compares it against what it opened. */
  layoutRevision: number
  /** Every thread reads these counters through atomics. */
  header: Int32Array
  /** These blocks hold the vectors, in ordinal order, with null where the store released a block to disk or never filled it. */
  blocks: Array<VectorBlockHandle<VectorBlockLayout> | null>
  /** These blocks hold the code records, in ordinal order. */
  codeBlocks: VectorBlockHandle<VectorCodeBlockLayout>[]
  /** These are the paths of the checkpoint files holding vectors, with an empty string where no ordinal reads a file any more. */
  vectorFiles: string[]
  /** This holds each ordinal's vector magnitude. */
  magnitudes: GrowableBuffer
  /** This holds one byte per ordinal, which reads 1 where the ordinal holds a live vector. */
  present: GrowableBuffer
  /** This holds one byte per ordinal, which reads 1 where the graph has yet to place the ordinal's vector. */
  unplaced: GrowableBuffer
  /** This holds one 32-bit count for each fixed run of ordinals, which counts the unplaced flags that the run holds, so that a reader can skip every run whose count reads 0. */
  unplacedChunks: GrowableBuffer
  /** This holds one byte per ordinal, which reads 1 where the field has removed the ordinal's document while it keeps the vector. */
  removed: GrowableBuffer
  /** This holds each ordinal's partition, or a negative marker where the store knows none. */
  partitions: GrowableBuffer
  /** This holds every document id, UTF-8 encoded end to end in ordinal order. */
  docIdBytes: GrowableBuffer
  /** This holds the byte each ordinal's id starts at, with one closing offset after the last. */
  docIdOffsets: GrowableBuffer
  /** This holds one byte per ordinal, which reads 1 where the ordinal holds a code record. */
  codePresent: GrowableBuffer
  /** This holds the index into `vectorFiles` of the file holding each ordinal's vector, or -1 where a block holds it. */
  diskFile: GrowableBuffer
  /** This holds the byte offset of each ordinal's vector inside its file. */
  diskOffset: GrowableBuffer
  /** This holds the centroid the quantizer takes every code against. */
  centroid: Float32Array
  /** This holds one 64-bit sequence per ordinal, the sequence of the write that added the ordinal's vector. */
  bornAt: GrowableBuffer
  /** This holds one 64-bit sequence per ordinal, the sequence of the write that removed or replaced its document, or 0 while the document holds it. */
  retiredAt: GrowableBuffer
  /** This holds one 64-bit entry per thread slot, the oldest pin that the thread holds plus 1, or 0 while it holds none. */
  pins: BigInt64Array
}

function fixedInt32(words: number): Int32Array {
  return new Int32Array(createFixedBuffer(words * 4), 0, words)
}

function fixedFloat32(length: number): Float32Array {
  return new Float32Array(createFixedBuffer(length * 4), 0, length)
}

function storeHeader(): Int32Array {
  const header = fixedInt32(STORE_HEADER_WORDS)
  Atomics.store(writeSequenceWords(header), STORE_WRITE_SEQUENCE_INT64, FIRST_WRITE_SEQUENCE)
  return header
}

export function writeSequenceWords(header: Int32Array): BigInt64Array {
  return new BigInt64Array(header.buffer, header.byteOffset, header.length / 2)
}

export function unplacedChunkCount(ordinals: number): number {
  return Math.floor(ordinals / UNPLACED_FLAG_CHUNK_ORDINALS) + 1
}

const STORE_TABLE_BYTES_PER_ORDINAL = {
  magnitudes: 8,
  present: 1,
  unplaced: 1,
  removed: 1,
  partitions: 4,
  docIdOffsets: 4,
  codePresent: 1,
  diskFile: 4,
  diskOffset: 4,
  bornAt: SEQUENCE_BYTES,
  retiredAt: SEQUENCE_BYTES,
}
const UNPLACED_CHUNK_BYTES = 4

const STORE_BYTES_PER_ORDINAL = Object.values(STORE_TABLE_BYTES_PER_ORDINAL).reduce((sum, bytes) => sum + bytes, 0)

export function storeReservedBytes(maxOrdinals: number): number {
  return (maxOrdinals + 1) * STORE_BYTES_PER_ORDINAL + unplacedChunkCount(maxOrdinals) * UNPLACED_CHUNK_BYTES
}

function perOrdinal(bytesPerOrdinal: number, maxOrdinals: number): GrowableBuffer {
  return createGrowableBuffer(VECTOR_STORE_INITIAL_CAPACITY * bytesPerOrdinal, (maxOrdinals + 1) * bytesPerOrdinal)
}

function inMemoryTable(maxOrdinals: number): GrowableBuffer {
  const buffer = perOrdinal(STORE_TABLE_BYTES_PER_ORDINAL.diskFile, maxOrdinals)
  new Int32Array(buffer, 0, buffer.byteLength / 4).fill(IN_MEMORY)
  return buffer
}

export function createSharedVectorStoreHandles(
  dimension: number,
  codeBits: OsqBits | null,
  blockBytes: number,
  maxOrdinals: number,
): SharedVectorStoreHandles {
  const table = (bytes: number) => perOrdinal(bytes, maxOrdinals)
  const sizes = STORE_TABLE_BYTES_PER_ORDINAL
  return {
    dimension,
    maxOrdinals,
    codeBits,
    layout: computeVectorBlockLayout(dimension, blockBytes),
    codeLayout: codeBits === null ? null : computeCodeBlockLayout(dimension, codeBits),
    layoutRevision: 0,
    header: storeHeader(),
    blocks: [],
    codeBlocks: [],
    vectorFiles: [],
    magnitudes: table(sizes.magnitudes),
    present: table(sizes.present),
    unplaced: table(sizes.unplaced),
    unplacedChunks: createGrowableBuffer(UNPLACED_CHUNK_BYTES, unplacedChunkCount(maxOrdinals) * UNPLACED_CHUNK_BYTES),
    removed: table(sizes.removed),
    partitions: table(sizes.partitions),
    docIdBytes: createGrowableBuffer(VECTOR_STORE_INITIAL_CAPACITY * 16, VECTOR_MEMORY_LIMITS.maxDocIdTableBytes),
    docIdOffsets: table(sizes.docIdOffsets),
    codePresent: table(sizes.codePresent),
    diskFile: inMemoryTable(maxOrdinals),
    diskOffset: table(sizes.diskOffset),
    centroid: fixedFloat32(dimension),
    bornAt: table(sizes.bornAt),
    retiredAt: table(sizes.retiredAt),
    pins: new BigInt64Array(createFixedBuffer(VECTOR_SCRATCH_SLOTS * SEQUENCE_BYTES), 0, VECTOR_SCRATCH_SLOTS),
  }
}

export function sharedVectorStoreBytes(handles: SharedVectorStoreHandles): number {
  let bytes = handles.header.byteLength + handles.centroid.byteLength
  for (const block of handles.blocks) {
    if (block !== null) bytes += blockBuffer(block).byteLength
  }
  for (const block of handles.codeBlocks) bytes += blockBuffer(block).byteLength
  bytes += handles.magnitudes.byteLength
  bytes += handles.present.byteLength
  bytes += handles.unplaced.byteLength
  bytes += handles.unplacedChunks.byteLength
  bytes += handles.removed.byteLength
  bytes += handles.partitions.byteLength
  bytes += handles.docIdBytes.byteLength
  bytes += handles.docIdOffsets.byteLength
  bytes += handles.codePresent.byteLength
  bytes += handles.diskFile.byteLength
  bytes += handles.diskOffset.byteLength
  bytes += handles.bornAt.byteLength
  bytes += handles.retiredAt.byteLength
  bytes += handles.pins.byteLength
  return bytes
}
