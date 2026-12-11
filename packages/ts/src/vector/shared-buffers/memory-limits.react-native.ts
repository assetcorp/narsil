import { reactNativeHost } from '../../runtime/react-native-host'
import {
  MAX_DOC_ID_TABLE_BYTES_IN_A_32_BIT_APP,
  MAX_DOC_ID_TABLE_BYTES_ON_A_PHONE,
  MAX_VECTOR_ORDINALS_IN_A_32_BIT_APP,
  MAX_VECTOR_ORDINALS_ON_A_PHONE,
  SIXTY_FOUR_BIT_ADDRESS_BITS,
  VECTOR_BLOCK_BYTES_IN_A_32_BIT_APP,
  VECTOR_BLOCK_BYTES_ON_A_PHONE,
} from '../constants'
import { DEFAULT_HNSW_M } from '../hnsw/constants'
import type { VectorMemoryLimits } from './memory-limits'

export type { VectorMemoryLimits } from './memory-limits'

let addressSpaceIs32Bit: boolean | undefined

function inA32BitApp(): boolean {
  if (addressSpaceIs32Bit === undefined) {
    const bits = reactNativeHost().addressBits?.() ?? null
    addressSpaceIs32Bit = bits !== null && bits < SIXTY_FOUR_BIT_ADDRESS_BITS
  }
  return addressSpaceIs32Bit
}

export const VECTOR_MEMORY_LIMITS: VectorMemoryLimits = {
  get maxOrdinals() {
    return inA32BitApp() ? MAX_VECTOR_ORDINALS_IN_A_32_BIT_APP : MAX_VECTOR_ORDINALS_ON_A_PHONE
  },
  get maxDocIdTableBytes() {
    return inA32BitApp() ? MAX_DOC_ID_TABLE_BYTES_IN_A_32_BIT_APP : MAX_DOC_ID_TABLE_BYTES_ON_A_PHONE
  },
  get blockBytes() {
    return inA32BitApp() ? VECTOR_BLOCK_BYTES_IN_A_32_BIT_APP : VECTOR_BLOCK_BYTES_ON_A_PHONE
  },
  get fullCapacityMaxM() {
    return inA32BitApp() ? DEFAULT_HNSW_M : Number.POSITIVE_INFINITY
  },
}

export function reserveVectorRegion(bytes: number): ArrayBuffer | null {
  return reactNativeHost().reserveMemory(bytes)
}

export function allocateFixedRegion(bytes: number): ArrayBuffer | null {
  return reactNativeHost().allocateMemory(bytes)
}

export function hostOwnsMemory(buffer: ArrayBufferLike): boolean {
  return reactNativeHost().ownsMemory(buffer)
}
