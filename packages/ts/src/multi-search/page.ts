import { multiSearchCore } from '#platform/multi-search-core'
import { ErrorCodes, NarsilError, normalizeSort } from '#platform/multi-search-host'
import { RESULT_WINDOW } from '../search/constants'
import { nextCursor, type Page } from './cursor'
import { fieldOrder, nativeRanks } from './identities'
import { anchorOf, type Candidate } from './rank'
import { add } from './statistics'
import type { Target } from './targets'

const ORDINARY = 1
const PIN = 2
const HEADER = 3

function select(entries: Uint8Array, offset: number, limit: number, depth: number, positional: boolean, skip: number) {
  const positions = new Uint32Array(HEADER + limit)
  const core = multiSearchCore()
  if (core?.resumeMergedPage) {
    const next = core.resumeMergedPage(entries, offset, depth, Number(positional), skip, RESULT_WINDOW, positions)
    if (next < 0)
      throw new NarsilError(
        next === -3 ? ErrorCodes.SEARCH_TOTAL_OVERFLOW : ErrorCodes.CONFIG_INVALID,
        'Invalid merged page',
      )
    return { positions, next }
  }
  let ordinary = 0
  let pin = depth
  let skipped = 0
  for (;;) {
    let at: number
    if (positional) {
      if (pin >= entries.length || pin >= RESULT_WINDOW) break
      at = pin++
    } else {
      while (ordinary < entries.length) {
        if (entries[ordinary] === ORDINARY) {
          if (!skip) break
          skip--
        }
        ordinary++
      }
      while (pin < entries.length && entries[pin] !== PIN) pin++
      if (pin < entries.length && (pin <= depth + skipped + positions[0] || ordinary === entries.length)) at = pin++
      else if (ordinary < entries.length) at = ordinary++
      else break
    }
    if (skipped < offset) skipped++
    else if (positions[0] < limit) positions[HEADER + positions[0]++] = at
    else return { positions, next: limit ? add(depth, offset + limit) : 0 }
    if (entries[at] === ORDINARY) positions[1] = at + 1
  }
  return { positions, next: 0 }
}

export function mergedDepths(
  depth: number,
  offset: number,
  limit: number,
  positional: boolean,
  hybrid: boolean,
  fixed: number | undefined,
  rerank: number | undefined,
  pins: number,
) {
  const core = multiSearchCore()
  if (core?.mergedDepths) {
    const output = new Uint32Array(3)
    const status = core.mergedDepths(
      depth,
      offset,
      limit,
      RESULT_WINDOW,
      Number(positional),
      Number(hybrid),
      fixed ?? 0,
      rerank ?? 0,
      pins,
      output,
    )
    if (status !== 0)
      throw new NarsilError(
        status === -3 ? ErrorCodes.SEARCH_TOTAL_OVERFLOW : ErrorCodes.SEARCH_WORK_CAP_EXCEEDED,
        'Invalid merged depth',
      )
    return { needed: output[0], fusionDepth: output[1], counted: output[2] }
  }
  const reach = add(positional || pins ? depth : 0, offset + limit)
  const stage = Math.max(Math.min(reach + 1, RESULT_WINDOW), rerank ? rerank + 1 : 0)
  const counted = fixed ?? reach
  const fusionDepth = fixed ?? (rerank ? stage : reach)
  return { needed: hybrid ? fusionDepth : stage + pins, fusionDepth, counted }
}

function afterAnchor(hits: Candidate[], anchor: Candidate, order: (a: Candidate, b: Candidate) => number) {
  const core = multiSearchCore()
  if (core?.identityRanks && hits.length) {
    const rows = [...hits, anchor]
    if (anchor.key) {
      const directions = normalizeSort(anchor.source.query.sort).map(field => field.direction)
      const positions = fieldOrder(
        rows,
        directions,
        hit => hit.key ?? [],
        hit => hit,
      )
      if (positions) return positions.indexOf(hits.length)
    } else {
      const ranks = nativeRanks(rows)
      if (ranks) {
        const offsets = Uint32Array.of(0, hits.length, rows.length)
        const scores = Float64Array.from(rows, hit => hit.score ?? 0)
        const lists = new Uint32Array(rows.length)
        if (
          core.mergeRankings(offsets, scores, ranks, rows.length, lists, new Uint32Array(rows.length)) !== rows.length
        )
          throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Cannot seek past the merged anchor')
        return lists.indexOf(1)
      }
    }
  }
  let lo = 0
  let hi = hits.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (order(hits[mid], anchor) <= 0) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function selectPage(
  ordered: Candidate[],
  pins: Set<Candidate>,
  targets: Target[],
  page: Page,
  order: (a: Candidate, b: Candidate) => number,
  positional: boolean,
  canPage: boolean,
  offset: number,
  limit: number,
) {
  const before = page.anchor
  const anchor: Candidate | undefined = before && {
    id: before.a,
    source: targets[before.i],
    key: before.k,
    score: before.s,
    document: {},
  }
  const skip =
    !positional && anchor ? afterAnchor(pins.size ? ordered.filter(hit => !pins.has(hit)) : ordered, anchor, order) : 0
  const entries = pins.size
    ? Uint8Array.from(ordered, hit => (pins.has(hit) ? PIN : ORDINARY))
    : new Uint8Array(ordered.length).fill(ORDINARY)
  const { positions, next } = select(entries, offset, limit, page.d, positional, skip)
  return {
    hasPage: positions[0] > 0,
    read(hits: Candidate[]) {
      const selected = Array.from(positions.subarray(HEADER, HEADER + positions[0]), at => hits[at])
      const cursor =
        canPage && next ? nextCursor(page, next, positions[1] ? anchorOf(hits[positions[1] - 1]) : before) : undefined
      return { selected, cursor }
    },
  }
}
