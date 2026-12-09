import {
  addToOrdinalFilter,
  blocksGrowthBytes,
  createOrdinalFilter,
  createSharedVectorStoreHandles,
  createVectorBlock,
  ErrorCodes,
  ensureBlockSlots,
  growBufferTo,
  grownByteLength,
  IN_MEMORY,
  magnitude,
  NarsilError,
  requireBytesWithinLimit,
  STORE_BLOCK_COUNT,
  STORE_CODE_BLOCK_COUNT,
  STORE_DOC_ID_BYTES,
  STORE_SLOTS,
  sequenceWritesOf,
  slotByteOffset,
  unplacedChunkCount,
} from '#platform/vector-host'
import type { OrdinalFilter } from '../ordinal-filter'
import type { OsqBits } from '../osq/quantize'
import type { GrowableBuffer } from '../shared-buffers/growable'
import { appendDocId } from './doc-ids'
import type { SharedVectorStoreHandles } from './handles'
import type { SequenceWrites } from './pins'
import type { DiskLocation } from './types'
import { openSharedVectorStore, type SharedVectorStoreView } from './view'

export interface OpenStore {
  handles: SharedVectorStoreHandles
  view: SharedVectorStoreView
  magnitudes: Float64Array
  present: Uint8Array
  partitions: Int32Array
  diskFile: Int32Array
  diskOffset: Uint32Array
  longestDocIdBytes: number
  sequences: SequenceWrites
}

export type OrdinalDocuments = ReadonlyArray<string | undefined>

export function openHandles(
  dimension: number,
  codeBits: OsqBits | null,
  blockBytes: number,
  maxOrdinals: number,
): OpenStore {
  const handles = createSharedVectorStoreHandles(dimension, codeBits, blockBytes, maxOrdinals)
  return {
    handles,
    view: openSharedVectorStore(handles, 0),
    magnitudes: new Float64Array(handles.magnitudes),
    present: new Uint8Array(handles.present),
    partitions: new Int32Array(handles.partitions),
    diskFile: new Int32Array(handles.diskFile),
    diskOffset: new Uint32Array(handles.diskOffset),
    longestDocIdBytes: 0,
    sequences: sequenceWritesOf(handles),
  }
}

export function relayout(store: OpenStore): void {
  store.handles.layoutRevision += 1
  store.view.adoptHandles(store.handles)
}

export function claimSlot(store: OpenStore, docId: string, cold: boolean): number {
  const ordinal = Atomics.load(store.handles.header, STORE_SLOTS)
  ensureOrdinal(store, ordinal, cold)
  store.diskFile[ordinal] = IN_MEMORY
  const idBytesBefore = Atomics.load(store.handles.header, STORE_DOC_ID_BYTES)
  appendDocId(store.handles, ordinal, docId)
  const idBytes = Atomics.load(store.handles.header, STORE_DOC_ID_BYTES) - idBytesBefore
  if (idBytes > store.longestDocIdBytes) store.longestDocIdBytes = idBytes
  return ordinal
}

export function publishOrdinal(store: OpenStore, ordinal: number): void {
  Atomics.store(store.handles.header, STORE_SLOTS, ordinal + 1)
  Atomics.store(store.present, ordinal, 1)
}

export function placeOnDisk(store: OpenStore, ordinal: number, vectorMagnitude: number, location: DiskLocation): void {
  store.magnitudes[ordinal] = vectorMagnitude
  store.diskOffset[ordinal] = location.offset
  store.diskFile[ordinal] = location.fileIndex
}

export function publishOnDisk(
  store: OpenStore,
  ordinal: number,
  vectorMagnitude: number,
  location: DiskLocation,
): void {
  placeOnDisk(store, ordinal, vectorMagnitude, location)
  publishOrdinal(store, ordinal)
}

export function relocateFiles(store: OpenStore, rewrite: (path: string) => string): void {
  const files = store.handles.vectorFiles
  if (files.length === 0) return
  for (let file = 0; file < files.length; file++) {
    if (files[file].length > 0) files[file] = rewrite(files[file])
  }
  relayout(store)
}

function ensureCodeSlot(store: OpenStore, ordinal: number): void {
  const { handles } = store
  if (handles.codeLayout === null) return
  const blockIndex = Math.floor(ordinal / handles.codeLayout.capacity)
  while (handles.codeBlocks.length <= blockIndex) {
    handles.codeBlocks.push(createVectorBlock(handles.codeLayout))
    Atomics.store(handles.header, STORE_CODE_BLOCK_COUNT, handles.codeBlocks.length)
    relayout(store)
  }
  ensureBlockSlots(handles.codeBlocks[blockIndex], (ordinal % handles.codeLayout.capacity) + 1)
}

function ensureFloatSlot(store: OpenStore, ordinal: number): void {
  const { handles } = store
  const blockIndex = Math.floor(ordinal / handles.layout.capacity)
  let changed = false
  while (handles.blocks.length <= blockIndex) {
    handles.blocks.push(null)
    changed = true
  }
  if (handles.blocks[blockIndex] === null) {
    handles.blocks[blockIndex] = createVectorBlock(handles.layout)
    changed = true
  }
  if (changed) {
    Atomics.store(handles.header, STORE_BLOCK_COUNT, handles.blocks.length)
    relayout(store)
  }
  const block = handles.blocks[blockIndex]
  if (block !== null) ensureBlockSlots(block, (ordinal % handles.layout.capacity) + 1)
}

const LONGEST_UTF8_BYTES_OF_A_UTF16_UNIT = 3
const encoder = new TextEncoder()

export function requireOrdinalWithinLimit(ordinal: number, maxOrdinals: number): void {
  if (ordinal < maxOrdinals) return
  throw new NarsilError(
    ErrorCodes.PARTITION_CAPACITY_EXCEEDED,
    `A vector field holds at most ${maxOrdinals} vectors, deleted ones included, until it is rebuilt`,
    { ordinal, maxOrdinals },
  )
}

export function requireRoomForSlot(store: OpenStore, docId: string): void {
  const { header, docIdBytes } = store.handles
  requireOrdinalWithinLimit(Atomics.load(header, STORE_SLOTS), store.handles.maxOrdinals)
  const heldBytes = Atomics.load(header, STORE_DOC_ID_BYTES)
  if (heldBytes + docId.length * LONGEST_UTF8_BYTES_OF_A_UTF16_UNIT <= docIdBytes.maxByteLength) return
  requireBytesWithinLimit(heldBytes + encoder.encode(docId).length, docIdBytes.maxByteLength)
}

export function ensureOrdinal(store: OpenStore, ordinal: number, cold: boolean): void {
  requireOrdinalWithinLimit(ordinal, store.handles.maxOrdinals)
  const { handles } = store
  growBufferTo(handles.magnitudes, (ordinal + 1) * 8)
  growBufferTo(handles.present, ordinal + 1)
  growBufferTo(handles.unplaced, ordinal + 1)
  growBufferTo(handles.unplacedChunks, unplacedChunkCount(ordinal) * 4)
  growBufferTo(handles.removed, ordinal + 1)
  growBufferTo(handles.partitions, (ordinal + 1) * 4)
  growBufferTo(handles.codePresent, ordinal + 1)
  const diskFileBytes = handles.diskFile.byteLength
  growBufferTo(handles.diskFile, (ordinal + 1) * 4)
  if (handles.diskFile.byteLength > diskFileBytes) {
    new Int32Array(handles.diskFile, 0, handles.diskFile.byteLength / 4).fill(IN_MEMORY, diskFileBytes / 4)
  }
  growBufferTo(handles.diskOffset, (ordinal + 1) * 4)
  growBufferTo(handles.bornAt, (ordinal + 1) * 8)
  growBufferTo(handles.retiredAt, (ordinal + 1) * 8)
  if (!cold) ensureFloatSlot(store, ordinal)
  ensureCodeSlot(store, ordinal)
}

function bufferGrowthBytes(buffer: GrowableBuffer, bytes: number): number {
  return grownByteLength(buffer.byteLength, bytes, buffer.maxByteLength) - buffer.byteLength
}

export function growthBytesFor(store: OpenStore, vectors: number): number {
  const { handles } = store
  const slots = Atomics.load(handles.header, STORE_SLOTS)
  const last = Math.min(slots + vectors, handles.maxOrdinals) - 1
  if (last < slots) return 0
  const idBytes = Atomics.load(handles.header, STORE_DOC_ID_BYTES)
  let bytes =
    bufferGrowthBytes(handles.magnitudes, (last + 1) * 8) +
    bufferGrowthBytes(handles.present, last + 1) +
    bufferGrowthBytes(handles.unplaced, last + 1) +
    bufferGrowthBytes(handles.unplacedChunks, unplacedChunkCount(last) * 4) +
    bufferGrowthBytes(handles.removed, last + 1) +
    bufferGrowthBytes(handles.partitions, (last + 1) * 4) +
    bufferGrowthBytes(handles.codePresent, last + 1) +
    bufferGrowthBytes(handles.diskFile, (last + 1) * 4) +
    bufferGrowthBytes(handles.diskOffset, (last + 1) * 4) +
    bufferGrowthBytes(handles.bornAt, (last + 1) * 8) +
    bufferGrowthBytes(handles.retiredAt, (last + 1) * 8) +
    bufferGrowthBytes(handles.docIdOffsets, (last + 2) * 4) +
    bufferGrowthBytes(handles.docIdBytes, idBytes + (last + 1 - slots) * store.longestDocIdBytes) +
    blocksGrowthBytes(handles.blocks, handles.layout, slots, last)
  if (handles.codeLayout !== null) bytes += blocksGrowthBytes(handles.codeBlocks, handles.codeLayout, slots, last)
  return bytes
}

export function writeVector(store: OpenStore, ordinal: number, vector: Float32Array): void {
  const block = store.view.blockOf(ordinal)
  const base = slotByteOffset(store.handles.layout, store.view.localOrdinal(ordinal)) / 4
  block.float32(base + vector.length).set(vector, base)
  store.magnitudes[ordinal] = magnitude(vector)
}

export function blockFullyCold(
  store: OpenStore,
  blockIndex: number,
  documents: OrdinalDocuments,
  replacedOrdinals: ReadonlySet<number>,
): boolean {
  const capacity = store.handles.layout.capacity
  const slots = Atomics.load(store.handles.header, STORE_SLOTS)
  const end = Math.min(slots, (blockIndex + 1) * capacity)
  if (end < (blockIndex + 1) * capacity) return false
  for (let ordinal = blockIndex * capacity; ordinal < end; ordinal++) {
    const held = documents[ordinal] !== undefined || replacedOrdinals.has(ordinal)
    if (held && store.diskFile[ordinal] === IN_MEMORY) return false
  }
  return true
}

export function fileHoldsSameBytes(
  store: OpenStore,
  ordinal: number,
  location: DiskLocation,
  fromFile: Float32Array,
): boolean {
  if (!store.view.readFromFile(location.fileIndex, location.offset, fromFile)) return false
  const held = store.view.vectorAt(ordinal)
  const fileWords = new Uint32Array(fromFile.buffer, fromFile.byteOffset, fromFile.length)
  const heldWords = new Uint32Array(held.buffer, held.byteOffset, held.length)
  for (let i = 0; i < fileWords.length; i++) if (fileWords[i] !== heldWords[i]) return false
  return true
}

export function forgetUnreferencedFiles(
  store: OpenStore,
  documents: OrdinalDocuments,
  replacedOrdinals: ReadonlySet<number>,
): number {
  const referenced = new Set<number>()
  for (let ordinal = 0; ordinal < documents.length; ordinal++) {
    const held = documents[ordinal] !== undefined || replacedOrdinals.has(ordinal)
    if (held && store.diskFile[ordinal] !== IN_MEMORY) {
      referenced.add(store.diskFile[ordinal])
    }
  }
  let forgotten = 0
  for (let file = 0; file < store.handles.vectorFiles.length; file++) {
    if (referenced.has(file) || store.handles.vectorFiles[file] === '') continue
    store.handles.vectorFiles[file] = ''
    forgotten += 1
  }
  return forgotten
}

export function partitionFilterOf(
  store: OpenStore | null,
  documents: OrdinalDocuments,
  partitionIds: ReadonlySet<number>,
): OrdinalFilter {
  const filter = createOrdinalFilter(documents.length)
  if (store === null) return filter
  let highest = -1
  for (const partitionId of partitionIds) {
    if (partitionId > highest) highest = partitionId
  }
  if (highest < 0) return filter
  const wanted = new Uint8Array(highest + 1)
  for (const partitionId of partitionIds) {
    if (partitionId >= 0) wanted[partitionId] = 1
  }
  for (let ordinal = 0; ordinal < documents.length; ordinal++) {
    if (documents[ordinal] === undefined) continue
    const partitionId = store.partitions[ordinal]
    if (partitionId < 0 || partitionId > highest || wanted[partitionId] === 0) continue
    addToOrdinalFilter(filter, ordinal)
  }
  return filter
}
