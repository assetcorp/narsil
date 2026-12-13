import type { NativeCore } from '../vector/native/types'

export interface MultiSearchCore extends NativeCore {
  countIdentities?(units: Uint16Array, offsets: Uint32Array): number
  fieldAverages?(documents: number, lengths: BigUint64Array, averages: Float64Array): number
  sparseWeights?(weight: number, k: number, ranks: BigUint64Array, scores: Float64Array): number
  weightedOrder?(
    offsets: Uint32Array,
    weights: Float64Array,
    k: number,
    ranks: Uint32Array,
    order: Uint32Array,
    scores: Float64Array,
  ): number
  rerank?(
    first: Float64Array,
    adapter: Float64Array,
    ranks: Uint32Array,
    order: Uint32Array,
    scores: Float64Array,
  ): number
  placeMergedPins?(ranks: Uint32Array, positions: BigUint64Array, depth: number, order: Int32Array): number
  resumeMergedPage?(
    entries: Uint8Array,
    offset: number,
    depth: number,
    positional: number,
    skip: number,
    window: number,
    positions: Uint32Array,
  ): number
  mergedDepths?(
    depth: number,
    offset: number,
    limit: number,
    window: number,
    positional: number,
    hybrid: number,
    fixed: number,
    rerank: number,
    pins: number,
    output: Uint32Array,
  ): number
  mergedCount?(
    total: number,
    exact: number,
    hybrid: number,
    text: number,
    vectors: number,
    distinct: number,
    ranked: number,
    extra: number,
    totals: BigUint64Array,
  ): number
}

export function multiSearchCore(): MultiSearchCore | null {
  return null
}
export const nativeSort: typeof import('./core.native').nativeSort | undefined = undefined
export const scoreMergedKeywords = null
