import {
  DEFAULT_HNSW_M,
  MAX_DOC_ID_TABLE_BYTES_IN_A_BROWSER,
  MAX_VECTOR_ORDINALS_IN_A_BROWSER,
  VECTOR_BLOCK_BYTES_IN_A_BROWSER,
} from '#platform/vector-core-host'
import type { VectorMemoryLimits } from './memory-limits'

export type { VectorMemoryLimits } from './memory-limits'

export const VECTOR_MEMORY_LIMITS: VectorMemoryLimits = {
  get maxOrdinals() {
    return MAX_VECTOR_ORDINALS_IN_A_BROWSER
  },
  get maxDocIdTableBytes() {
    return MAX_DOC_ID_TABLE_BYTES_IN_A_BROWSER
  },
  get blockBytes() {
    return VECTOR_BLOCK_BYTES_IN_A_BROWSER
  },
  get fullCapacityMaxM() {
    return DEFAULT_HNSW_M
  },
}

export function reserveVectorRegion(_bytes: number): ArrayBuffer | null {
  return null
}

export function allocateFixedRegion(_bytes: number): ArrayBuffer | null {
  return null
}

export function hostOwnsMemory(_buffer: ArrayBufferLike): boolean {
  return false
}
