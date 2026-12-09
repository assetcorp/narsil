import { INITIAL_UPPER_SLOTS, VECTOR_SCRATCH_SLOTS, VECTOR_STORE_INITIAL_CAPACITY } from '#platform/vector-core-host'
import type { VectorMetric } from '../brute-force'
import { createFixedBuffer, createGrowableBuffer, type GrowableBuffer } from '../shared-buffers/growable'

export const GRAPH_ENTRY_POINT = 0
export const GRAPH_TOP_LAYER = 1
export const GRAPH_M = 2
export const GRAPH_MMAX0 = 3
export const GRAPH_EF_CONSTRUCTION = 4
export const GRAPH_METRIC = 5
export const GRAPH_RETIRED = 6
export const GRAPH_NODE_COUNT = 32
export const GRAPH_TOMBSTONE_COUNT = 33
export const GRAPH_UNLINKED_NODES = 34
export const GRAPH_INCOMING_UNCOUNTED = 35
export const GRAPH_UPPER_USED = 64
export const GRAPH_SLOTS = 65
export const GRAPH_UPPER_CAPACITY = 66
export const GRAPH_SLOT_CAPACITY = 67
export const GRAPH_LOCK = 96
export const GRAPH_WRITERS_WAITING = 97
export const GRAPH_ENTRY_LOCK = 128
const GRAPH_HEADER_WORDS = 160

export const HELD_WRITE = 0
export const HELD_WRITE_VERSION = 1
export const HELD_GRAPH = 2
export const HELD_FENCE = 3
export const HELD_GRAPH_WAITING = 4
export const HELD_ENTRY = 5
export const HELD_WORDS_PER_THREAD = 32

const METRIC_CODES: readonly VectorMetric[] = ['cosine', 'dotProduct', 'euclidean']

/**
 * A thread opens these handles so that it can search or extend one graph in
 * place. They name the counters every thread reads through atomics, the
 * adjacency arrays that grow without moving, the lock word of every node, and
 * the record of the locks each thread holds, which the main thread reads to
 * release what a dead thread left behind.
 *
 * @internal
 */
export interface SharedGraphHandles {
  /** This holds the entry point, the layer count, the node counts, the arena cursor, and the graph's shape. */
  header: Int32Array
  /** This holds each ordinal's top layer plus one, and it reads zero where the graph holds no node there. */
  nodeLevels: GrowableBuffer
  /** This holds the base layer's neighbours, a count followed by that many neighbours for each ordinal. */
  level0: GrowableBuffer
  /** This holds where each ordinal's upper layers start plus one, and it reads zero where the ordinal reaches none. */
  upperBase: GrowableBuffer
  /** This holds every upper layer's neighbours, a count followed by that many neighbours for each layer. */
  upper: GrowableBuffer
  /** This holds one lock word per ordinal. */
  locks: GrowableBuffer
  /** This holds one byte per ordinal, which reads 1 once a caller removes the document. */
  tombstones: GrowableBuffer
  /** This holds one word per ordinal, the number of base-layer lists that hold that ordinal. */
  incoming: GrowableBuffer
  /** This holds one byte per ordinal, which reads 1 from the moment a node is placed or loses a base-layer connection until the next pass checks that its nearest neighbour links back to it. */
  nearestLinkDue: GrowableBuffer
  /** This records the node lock and the graph lock each thread slot holds right now. */
  heldLocks: Int32Array
}

export interface SharedGraphShape {
  /** Each node keeps this many neighbours on an upper layer. */
  m: number
  /** Each node keeps this many neighbours on the base layer. */
  mMax0: number
  /** The builder explores this many candidates while placing each node. */
  efConstruction: number
  /** The graph ranks by this metric. */
  metric: VectorMetric
}

function graphTableBytesPerOrdinal(m: number, mMax0: number) {
  return {
    nodeLevels: 1,
    level0: (mMax0 + 2) * 4,
    upperBase: 4,
    upper: (m + 2) * 4,
    locks: 4,
    tombstones: 1,
    incoming: 4,
    nearestLinkDue: 1,
  }
}

export function graphBytesPerOrdinal(m: number, mMax0: number): number {
  return Object.values(graphTableBytesPerOrdinal(m, mMax0)).reduce((sum, bytes) => sum + bytes, 0)
}

export function createSharedGraphHandles(shape: SharedGraphShape, maxOrdinals: number): SharedGraphHandles {
  const header = new Int32Array(createFixedBuffer(GRAPH_HEADER_WORDS * 4), 0, GRAPH_HEADER_WORDS)
  header[GRAPH_ENTRY_POINT] = -1
  header[GRAPH_TOP_LAYER] = -1
  header[GRAPH_M] = shape.m
  header[GRAPH_MMAX0] = shape.mMax0
  header[GRAPH_EF_CONSTRUCTION] = shape.efConstruction
  header[GRAPH_METRIC] = Math.max(0, METRIC_CODES.indexOf(shape.metric))
  const sizes = graphTableBytesPerOrdinal(shape.m, shape.mMax0)
  const table = (bytes: number, initialOrdinals: number) =>
    createGrowableBuffer(initialOrdinals * bytes, maxOrdinals * bytes)
  const heldWords = VECTOR_SCRATCH_SLOTS * HELD_WORDS_PER_THREAD

  const handles: SharedGraphHandles = {
    header,
    nodeLevels: table(sizes.nodeLevels, VECTOR_STORE_INITIAL_CAPACITY),
    level0: table(sizes.level0, VECTOR_STORE_INITIAL_CAPACITY),
    upperBase: table(sizes.upperBase, VECTOR_STORE_INITIAL_CAPACITY),
    upper: table(sizes.upper, INITIAL_UPPER_SLOTS),
    locks: table(sizes.locks, VECTOR_STORE_INITIAL_CAPACITY),
    tombstones: table(sizes.tombstones, VECTOR_STORE_INITIAL_CAPACITY),
    incoming: table(sizes.incoming, VECTOR_STORE_INITIAL_CAPACITY),
    nearestLinkDue: table(sizes.nearestLinkDue, VECTOR_STORE_INITIAL_CAPACITY),
    heldLocks: new Int32Array(createFixedBuffer(heldWords * 4), 0, heldWords),
  }
  publishGraphCapacity(handles)
  return handles
}

function raiseHeaderWord(header: Int32Array, word: number, value: number): void {
  for (;;) {
    const seen = Atomics.load(header, word)
    if (seen >= value) return
    if (Atomics.compareExchange(header, word, seen, value) === seen) return
  }
}

export function publishGraphCapacity(handles: SharedGraphHandles): void {
  const level0Stride = handles.header[GRAPH_MMAX0] + 2
  const slotCapacity = Math.min(
    handles.nodeLevels.byteLength,
    Math.floor(handles.level0.byteLength / (level0Stride * 4)),
    Math.floor(handles.upperBase.byteLength / 4),
    Math.floor(handles.locks.byteLength / 4),
    handles.tombstones.byteLength,
    Math.floor(handles.incoming.byteLength / 4),
    handles.nearestLinkDue.byteLength,
  )
  raiseHeaderWord(handles.header, GRAPH_SLOT_CAPACITY, slotCapacity)
  raiseHeaderWord(handles.header, GRAPH_UPPER_CAPACITY, Math.floor(handles.upper.byteLength / 4))
}

export function graphShapeOf(header: Int32Array): SharedGraphShape {
  return {
    m: header[GRAPH_M],
    mMax0: header[GRAPH_MMAX0],
    efConstruction: header[GRAPH_EF_CONSTRUCTION],
    metric: METRIC_CODES[header[GRAPH_METRIC]] ?? 'cosine',
  }
}
