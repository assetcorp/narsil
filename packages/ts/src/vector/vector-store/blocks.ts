import {
  MAX_WASM_PAGES,
  VECTOR_BLOCK_INITIAL_SLOTS,
  VECTOR_BLOCK_MAX_BYTES,
  VECTOR_SCRATCH_SLOTS,
  WASM_PAGE_BYTES,
} from '#platform/vector-core-host'
import {
  createGrowableBuffer,
  fixedView,
  type GrowableBuffer,
  growBufferTo,
  grownByteLength,
  nextGrowthTarget,
  sharedMemoryAvailable,
} from '../shared-buffers/growable'
import { type ArenaSimd, createArenaSimd, createSharedArenaSimd } from '../simd'

const SCRATCH_ALIGNMENT_BYTES = 16

export function alignUp(bytes: number): number {
  return Math.ceil(bytes / SCRATCH_ALIGNMENT_BYTES) * SCRATCH_ALIGNMENT_BYTES
}

/**
 * This geometry gives the byte offset of every region inside one block. A
 * block begins with one query scratch for each thread slot, and the slots
 * follow them, each holding one record of a fixed stride.
 *
 * @internal
 */
export interface BlockGeometry {
  /** Each thread's query scratch spans this many bytes. */
  scratchStride: number
  /** The slots start at this byte offset. */
  slotsOffset: number
  /** Each slot spans this many bytes. */
  slotStride: number
  /** The block holds this many slots at most. */
  capacity: number
}

/**
 * This is the geometry of a block holding float32 vectors, one per slot.
 *
 * @internal
 */
export interface VectorBlockLayout extends BlockGeometry {
  /** Every vector of the field has this many components. */
  dimension: number
}

export function computeVectorBlockLayout(
  dimension: number,
  blockBytes: number = VECTOR_BLOCK_MAX_BYTES,
): VectorBlockLayout {
  const scratchStride = alignUp(dimension * 4)
  const slotsOffset = alignUp(VECTOR_SCRATCH_SLOTS * scratchStride)
  const slotStride = alignUp(dimension * 4)
  return {
    dimension,
    scratchStride,
    slotsOffset,
    slotStride,
    capacity: Math.max(1, Math.floor((Math.min(blockBytes, VECTOR_BLOCK_MAX_BYTES) - slotsOffset) / slotStride)),
  }
}

/**
 * One block keeps its bytes in a shared WebAssembly memory that every thread
 * binds the distance kernels to, in a private WebAssembly memory where the
 * runtime shares no memory, or in plain bytes where the runtime offers no
 * WebAssembly.
 *
 * @internal
 */
export type VectorBlockStorage =
  | { kind: 'shared-memory'; memory: WebAssembly.Memory }
  | { kind: 'private-memory'; simd: ArenaSimd }
  | { kind: 'bytes'; buffer: GrowableBuffer }

/**
 * This handle names one block of a field, which every thread holding the
 * field opens separately.
 *
 * @internal
 */
export interface VectorBlockHandle<Layout extends BlockGeometry = BlockGeometry> {
  /** The block follows this layout. */
  layout: Layout
  /** The block keeps its bytes here. */
  storage: VectorBlockStorage
}

function initialBlockBytes(layout: BlockGeometry): number {
  return layout.slotsOffset + VECTOR_BLOCK_INITIAL_SLOTS * layout.slotStride
}

function pagesFor(bytes: number): number {
  return Math.ceil(bytes / WASM_PAGE_BYTES)
}

function createSharedMemory(pages: number, maximumPages: number): WebAssembly.Memory | null {
  if (!sharedMemoryAvailable() || typeof WebAssembly === 'undefined') return null
  try {
    const memory = new WebAssembly.Memory({ initial: pages, maximum: maximumPages, shared: true })
    return createSharedArenaSimd(memory) === null ? null : memory
  } catch {
    return null
  }
}

function blockMaximumPages(layout: BlockGeometry, initialPages: number): number {
  return Math.min(MAX_WASM_PAGES, Math.max(initialPages, pagesFor(fullBlockBytes(layout))))
}

export function createVectorBlock<Layout extends BlockGeometry>(layout: Layout): VectorBlockHandle<Layout> {
  const initialBytes = initialBlockBytes(layout)
  const initialPages = pagesFor(initialBytes)
  const shared = createSharedMemory(initialPages, blockMaximumPages(layout, initialPages))
  if (shared !== null) return { layout, storage: { kind: 'shared-memory', memory: shared } }

  const simd = createArenaSimd()
  if (simd !== null) {
    const missing = pagesFor(initialBytes) - simd.memory.buffer.byteLength / WASM_PAGE_BYTES
    if (missing > 0) simd.memory.grow(missing)
    return { layout, storage: { kind: 'private-memory', simd } }
  }

  return { layout, storage: { kind: 'bytes', buffer: createGrowableBuffer(initialBytes, fullBlockBytes(layout)) } }
}

function fullBlockBytes(layout: BlockGeometry): number {
  return Math.min(VECTOR_BLOCK_MAX_BYTES, layout.slotsOffset + layout.capacity * layout.slotStride)
}

function growMemoryTo(memory: WebAssembly.Memory, bytes: number, layout: BlockGeometry): void {
  const have = memory.buffer.byteLength
  if (have >= bytes) return
  memory.grow(pagesFor(nextGrowthTarget(have, bytes, fullBlockBytes(layout))) - have / WASM_PAGE_BYTES)
}

export function ensureBlockSlots(handle: VectorBlockHandle, slots: number): void {
  const bytes = handle.layout.slotsOffset + Math.min(slots, handle.layout.capacity) * handle.layout.slotStride
  const storage = handle.storage
  if (storage.kind === 'bytes') {
    growBufferTo(storage.buffer, bytes)
    return
  }
  growMemoryTo(storage.kind === 'shared-memory' ? storage.memory : storage.simd.memory, bytes, handle.layout)
}

function blockGrowthBytes(handle: VectorBlockHandle | null, layout: BlockGeometry, slots: number): number {
  const bytes = layout.slotsOffset + Math.min(slots, layout.capacity) * layout.slotStride
  if (handle !== null && handle.storage.kind === 'bytes') {
    const buffer = handle.storage.buffer
    return grownByteLength(buffer.byteLength, bytes, buffer.maxByteLength) - buffer.byteLength
  }
  const have = handle === null ? 0 : blockBuffer(handle).byteLength
  const start = handle === null ? pagesFor(initialBlockBytes(layout)) * WASM_PAGE_BYTES : have
  return grownByteLength(start, bytes, fullBlockBytes(layout), WASM_PAGE_BYTES) - have
}

export function blocksGrowthBytes(
  blocks: readonly (VectorBlockHandle | null)[],
  layout: BlockGeometry,
  firstOrdinal: number,
  lastOrdinal: number,
): number {
  let bytes = 0
  const lastBlock = Math.floor(lastOrdinal / layout.capacity)
  for (let block = Math.floor(firstOrdinal / layout.capacity); block <= lastBlock; block++) {
    const slots = block === lastBlock ? (lastOrdinal % layout.capacity) + 1 : layout.capacity
    bytes += blockGrowthBytes(blocks[block] ?? null, layout, slots)
  }
  return bytes
}

export function blockBuffer(handle: VectorBlockHandle): GrowableBuffer {
  const storage = handle.storage
  if (storage.kind === 'bytes') return storage.buffer
  return storage.kind === 'shared-memory' ? storage.memory.buffer : storage.simd.memory.buffer
}

export const NOTHING_STAGED = -1
export const QUERY_STAGED = -2

export interface OpenVectorBlock {
  readonly handle: VectorBlockHandle
  readonly simd: ArenaSimd | null
  readonly hasScratch: boolean
  readonly scratchByteOffset: number
  /** This reads the ordinal whose record the scratch holds, or a marker for the query or for nothing. */
  stagedOrdinal: number
  /** Returns a float32 view over the block that spans at least the given positive count of elements. */
  float32(neededLength: number): Float32Array
  /** Returns a byte view over the block that spans at least the given positive count of bytes. */
  bytes(neededLength: number): Uint8Array
  /** Returns a data view over the block that spans at least the given positive count of bytes, over the same buffer as the byte view. */
  data(neededLength: number): DataView
}

export function openVectorBlock(handle: VectorBlockHandle, threadSlot: number): OpenVectorBlock {
  const { layout, storage } = handle
  const simd =
    storage.kind === 'shared-memory'
      ? createSharedArenaSimd(storage.memory)
      : storage.kind === 'private-memory'
        ? storage.simd
        : null
  const hasScratch = simd !== null && threadSlot >= 0 && threadSlot < VECTOR_SCRATCH_SLOTS
  const scratchSlot = hasScratch ? threadSlot : 0

  let float32View: Float32Array
  let byteView: Uint8Array
  let dataView: DataView

  function rebindViews(): void {
    const buffer = blockBuffer(handle)
    float32View = fixedView(buffer, Float32Array)
    byteView = fixedView(buffer, Uint8Array)
    dataView = new DataView(buffer, 0, byteView.length)
  }

  rebindViews()

  return {
    handle,
    simd,
    hasScratch,
    scratchByteOffset: scratchSlot * layout.scratchStride,
    stagedOrdinal: NOTHING_STAGED,
    float32(neededLength: number): Float32Array {
      if (neededLength > float32View.length) rebindViews()
      return float32View
    },
    bytes(neededLength: number): Uint8Array {
      if (neededLength > byteView.length) rebindViews()
      return byteView
    },
    data(neededLength: number): DataView {
      if (neededLength > byteView.length) rebindViews()
      return dataView
    },
  }
}

export function slotByteOffset(layout: BlockGeometry, localOrdinal: number): number {
  return layout.slotsOffset + localOrdinal * layout.slotStride
}
