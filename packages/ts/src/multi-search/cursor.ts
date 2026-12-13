import {
  bindingBytes,
  decodeCursorText,
  decodeScore,
  ErrorCodes,
  encodeCursorText,
  encodeScore,
  exceedsCodePoints,
  loadDigest,
  NarsilError,
  normalizeSort,
  sortModeOf,
} from '#platform/multi-search-host'
import type { ComparableSortValue } from '../core/ordering'
import { SORT_VALUE_MAX_CODE_POINTS } from '../core/ordering/constants'
import { DEFAULT_RANK_CONSTANT, MAX_CURSOR_ANCHOR_CODE_POINTS, MAX_CURSOR_LENGTH } from '../search/constants'
import type { MergeOptions } from '../types/multi-search'
import { MAX_BINDING_BYTES } from './constants'
import { uniqueKeys } from './json'
import type { Target } from './targets'

export interface Anchor {
  i: number
  a: string
  s?: number
  k?: ComparableSortValue[]
}
export interface Page {
  d: number
  q: string
  anchor?: Anchor
}
export function badCursor(): never {
  throw new NarsilError(ErrorCodes.SEARCH_INVALID_CURSOR, 'Invalid merged search cursor')
}

async function binding(targets: Target[], merge: MergeOptions) {
  const entries = targets.map(t => {
    const { document: _, highlight: _h, includeScoreComponents: _s, ...query } = t.target.query
    if (t.keyword) query.scoring = t.shared ? 'dfs' : (query.scoring ?? t.entry.config.defaultScoring ?? 'local')
    if (query.vector?.value !== undefined) query.vector = { ...query.vector, value: Array.from(query.vector.value) }
    return [t.index, t.identity, t.target.fieldMap ?? {}, t.target.weight ?? 1, query]
  })
  const { limit: _, offset: _o, searchAfter: _a, facets: _f, group: _g, includeScores: _s, sort, ...rest } = merge
  if (!sort) rest.ranking ??= 'score'
  if (rest.ranking === 'rank') rest.k ??= DEFAULT_RANK_CONSTANT
  const settings = sort
    ? { ...rest, sort: normalizeSort(sort).map(field => [field.field, field.direction, sortModeOf(field)]) }
    : rest
  const bytes = bindingBytes(['multi-search', 1, entries, settings])
  if (bytes.length > MAX_BINDING_BYTES)
    throw new NarsilError(ErrorCodes.SEARCH_WORK_CAP_EXCEEDED, 'The merged search exceeds the cursor binding limit')
  return Array.from((await loadDigest()).sha256(bytes), v => v.toString(16).padStart(2, '0')).join('')
}
function validKey(value: unknown) {
  if (typeof value === 'string') return !exceedsCodePoints(value, SORT_VALUE_MAX_CODE_POINTS)
  return value === null || typeof value === 'boolean' || Number.isFinite(value)
}
export async function pageOf(targets: Target[], merge: MergeOptions): Promise<Page> {
  const q = await binding(targets, merge)
  const cursor = merge.searchAfter
  if (cursor === undefined) return { q, d: 0 }
  if (typeof cursor !== 'string' || cursor.length > MAX_CURSOR_LENGTH) badCursor()
  let value: unknown
  try {
    const json = decodeCursorText(cursor)
    if (encodeCursorText(json) !== cursor) badCursor()
    value = JSON.parse(json)
    if (!uniqueKeys(json)) badCursor()
  } catch {
    badCursor()
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) badCursor()
  const data = value as Record<string, unknown>
  const { d, i, a, k, s } = data
  if (data.m !== 1 || data.q !== q || typeof d !== 'number' || !Number.isSafeInteger(d) || d < 1) badCursor()
  const size = Object.keys(data).length
  if (size === 3) {
    if (d > (merge.pinned?.length ?? 0)) badCursor()
    return { q, d }
  }
  if (
    size !== 6 ||
    typeof i !== 'number' ||
    !Number.isInteger(i) ||
    i < 0 ||
    i >= targets.length ||
    typeof a !== 'string' ||
    !a ||
    exceedsCodePoints(a, MAX_CURSOR_ANCHOR_CODE_POINTS)
  )
    badCursor()
  if (merge.sort) {
    if (!Array.isArray(k) || k.length !== normalizeSort(merge.sort).length || !k.every(validKey)) badCursor()
    return { q, d, anchor: { i, a, k } }
  }
  const score = decodeScore(s)
  if (score === undefined) badCursor()
  return { q, d, anchor: { i, a, s: score } }
}
export function nextCursor(page: Page, d: number, anchor?: Anchor) {
  const fields = anchor === undefined ? {} : anchor.k ? anchor : { ...anchor, s: encodeScore(anchor.s ?? 0) }
  const encoded = encodeCursorText(JSON.stringify({ m: 1, q: page.q, d, ...fields }))
  if (encoded.length > MAX_CURSOR_LENGTH) badCursor()
  return encoded
}
