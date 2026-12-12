import { multiSearchCore, nativeSort } from '#platform/multi-search-core'
import { ErrorCodes, NarsilError } from '#platform/multi-search-host'
import type { ComparableSortValue, SortDirection } from '../core/ordering'
import { MAX_RESPONSE_BYTES } from './constants'
import type { Candidate } from './rank'

export function nativeRanks(entries: readonly { id: string; source: { index: string } }[]) {
  const core = multiSearchCore()
  let length = 0
  for (const entry of entries) length += entry.id.length + entry.source.index.length
  if (length > MAX_RESPONSE_BYTES / Uint16Array.BYTES_PER_ELEMENT)
    throw new NarsilError(ErrorCodes.SEARCH_WORK_CAP_EXCEEDED, 'Candidate identities exceed the memory budget')
  if (!core?.identityRanks) return undefined
  const units = new Uint16Array(length)
  const offsets = new Uint32Array(2 * entries.length + 1)
  let at = 0
  let field = 0
  function write(value: string) {
    for (let i = 0; i < value.length; i++) units[at++] = value.charCodeAt(i)
    offsets[++field] = at
  }
  for (const entry of entries) {
    write(entry.id)
    write(entry.source.index)
  }
  const ranks = new Uint32Array(entries.length)
  if (core.identityRanks(units, offsets, ranks) !== 0)
    throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Invalid candidate identities')
  return ranks
}

export function fieldOrder<T>(
  entries: T[],
  directions: readonly SortDirection[],
  key: (entry: T) => readonly ComparableSortValue[],
  identify: (entry: T) => { id: string; source: { index: string } },
) {
  if (!entries.length) return
  let bytes = 0
  for (const entry of entries) {
    for (const value of key(entry)) {
      bytes += 1 + Float64Array.BYTES_PER_ELEMENT + 2 * Uint32Array.BYTES_PER_ELEMENT
      if (typeof value === 'string') bytes += value.length * Uint16Array.BYTES_PER_ELEMENT
    }
    if (bytes > MAX_RESPONSE_BYTES)
      throw new NarsilError(ErrorCodes.SEARCH_WORK_CAP_EXCEEDED, 'Sort keys exceed the memory budget')
  }
  const ranks = nativeRanks(entries.map(identify))
  return ranks && nativeSort?.(entries.map(key), directions, ranks)
}

export function nativeFusion(text: Candidate[], vector: Candidate[], strategy: number, k: number, alpha: number) {
  const core = multiSearchCore()
  if (!core?.identityRanks) return
  const entries = [...text, ...vector]
  const ranks = nativeRanks(entries)
  if (!ranks) return
  const count = entries.length
  const hits = new Array<Candidate>(count)
  const order = new Uint32Array(count)
  const values = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    hits[ranks[i]] ??= entries[i]
    order[i] = i
    values[i] = entries[i].score ?? 0
  }
  const keys = new Uint32Array(count)
  const scores = new Float64Array(count)
  const split = text.length
  const found = core.fuse(
    strategy,
    k,
    alpha,
    ranks.subarray(0, split),
    values.subarray(0, split),
    ranks.subarray(split),
    values.subarray(split),
    order,
    keys,
    scores,
  )
  if (found < 0)
    throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'The hybrid rankings cannot be fused', { status: found })
  return Array.from(keys.subarray(0, found), (key, i) => ({ ...hits[key], score: scores[i] }))
}
