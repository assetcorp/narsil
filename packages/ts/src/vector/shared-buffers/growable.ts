import { ErrorCodes, NarsilError } from '#platform/vector-core-host'
import { allocateFixedRegion } from '#platform/vector-memory-limits'
import { createRegionBuffer, reservationRefused } from './region'

/**
 * This buffer grows in place, so a typed array built over it without an
 * explicit length reports the new length after every growth, on every thread
 * that holds it.
 *
 * @internal
 */
export type GrowableBuffer = SharedArrayBuffer | ArrayBuffer

export function sharedMemoryAvailable(): boolean {
  return typeof SharedArrayBuffer === 'function'
}

const resizableBuffersAvailable = typeof (ArrayBuffer.prototype as { resize?: unknown }).resize === 'function'

function reserveGrowableBuffer(initial: number, maxBytes: number): GrowableBuffer {
  if (sharedMemoryAvailable()) {
    return new SharedArrayBuffer(initial, { maxByteLength: maxBytes })
  }
  const region = resizableBuffersAvailable ? null : createRegionBuffer(initial, maxBytes)
  return region ?? new ArrayBuffer(initial, { maxByteLength: maxBytes })
}

export function createGrowableBuffer(initialBytes: number, maxBytes: number): GrowableBuffer {
  const initial = Math.min(initialBytes, maxBytes)
  try {
    return reserveGrowableBuffer(initial, maxBytes)
  } catch (err) {
    throw reservationRefused(maxBytes, err)
  }
}

export function createFixedBuffer(bytes: number): GrowableBuffer {
  if (sharedMemoryAvailable()) return new SharedArrayBuffer(bytes)
  return allocateFixedRegion(bytes) ?? new ArrayBuffer(bytes)
}

export function nextGrowthTarget(have: number, needed: number, max: number): number {
  return Math.min(max, Math.max(needed, have * 2))
}

export function grownByteLength(have: number, needed: number, max: number, step = 1): number {
  let size = have
  while (size < needed) {
    const next = Math.ceil(nextGrowthTarget(size, Math.min(needed, size + 1), max) / step) * step
    if (next <= size) return size
    size = next
  }
  return size
}

export function growBufferTo(buffer: GrowableBuffer, bytes: number): void {
  const held = buffer.byteLength
  if (held >= bytes) return
  resizeBuffer(buffer, bytes, nextGrowthTarget(held, bytes, buffer.maxByteLength))
}

export function growBufferToExactly(buffer: GrowableBuffer, bytes: number): void {
  if (buffer.byteLength >= bytes) return
  resizeBuffer(buffer, bytes, bytes)
}

export function requireBytesWithinLimit(bytes: number, maxBytes: number): void {
  if (bytes <= maxBytes) return
  throw new NarsilError(
    ErrorCodes.PARTITION_CAPACITY_EXCEEDED,
    `A vector structure needs ${bytes} bytes where it may hold at most ${maxBytes}`,
    { bytes, maxBytes },
  )
}

function resizeBuffer(buffer: GrowableBuffer, bytes: number, target: number): void {
  requireBytesWithinLimit(bytes, buffer.maxByteLength)
  if (buffer instanceof ArrayBuffer) {
    buffer.resize(target)
    return
  }
  try {
    buffer.grow(target)
  } catch (err) {
    if (buffer.byteLength < bytes) throw err
  }
}

interface FixedViewConstructor<View> {
  new (buffer: ArrayBufferLike, byteOffset: number, length: number): View
  readonly BYTES_PER_ELEMENT: number
}

export function fixedView<View>(buffer: GrowableBuffer, kind: FixedViewConstructor<View>): View {
  return new kind(buffer, 0, Math.floor(buffer.byteLength / kind.BYTES_PER_ELEMENT))
}
