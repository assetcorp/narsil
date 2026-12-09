import { SHARED_TEXT_SCRATCH_BYTES } from './constants'

let decoderReadsSharedMemory: boolean | null = null
let scratch: Uint8Array | null = null

function sharedViewsDecode(): boolean {
  try {
    new TextDecoder().decode(new Uint8Array(new SharedArrayBuffer(1)))
    return true
  } catch {
    return false
  }
}

function needsCopy(bytes: Uint8Array): boolean {
  if (bytes.buffer instanceof ArrayBuffer) return false
  decoderReadsSharedMemory ??= sharedViewsDecode()
  return !decoderReadsSharedMemory
}

export function unsharedBytes(bytes: Uint8Array): Uint8Array {
  return needsCopy(bytes) ? bytes.slice() : bytes
}

export function decodeText(decoder: TextDecoder, bytes: Uint8Array): string {
  if (!needsCopy(bytes)) return decoder.decode(bytes)
  if (bytes.length > SHARED_TEXT_SCRATCH_BYTES) return decoder.decode(bytes.slice())
  scratch ??= new Uint8Array(SHARED_TEXT_SCRATCH_BYTES)
  scratch.set(bytes)
  return decoder.decode(scratch.subarray(0, bytes.length))
}
