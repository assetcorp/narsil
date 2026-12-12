import { multiSearchCore } from '#platform/multi-search-core'
import { ErrorCodes, NarsilError, normalizeSort } from '#platform/multi-search-host'
import { RESULT_WINDOW } from '../search/constants'
import { nextCursor, type Page } from './cursor'
import { fieldOrder, nativeRanks } from './identities'
import { anchorOf, type Candidate, identity } from './rank'
import { add } from './statistics'
import type { Target } from './targets'

const ORDINARY = 1
const PIN = 2
const HEADER = 3

function select(eligible: Uint8Array, offset: number, limit: number) {
  const positions = new Uint32Array(HEADER + limit)
  const core = multiSearchCore()
  if (core?.selectMergedPage) {
    if (core.selectMergedPage(eligible, offset, positions) !== 0) {
      throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Invalid merged page')
    }
    return positions
  }
  let skipped = 0
  for (const [at, kind] of eligible.entries()) {
    if (!kind) continue
    if (skipped < offset) skipped++
    else if (positions[0] < limit) positions[HEADER + positions[0]++] = at
    else {
      positions[2] = 1
      break
    }
    if (kind === ORDINARY) positions[1] = at + 1
  }
  return positions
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
  pins: Set<string>,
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
  let skip =
    !positional && anchor
      ? afterAnchor(pins.size ? ordered.filter(hit => !pins.has(identity(hit))) : ordered, anchor, order)
      : 0
  const eligible = new Uint8Array(ordered.length)
  for (const [at, hit] of ordered.entries()) {
    const pinned = pins.size > 0 && pins.has(identity(hit))
    if (positional || pinned) {
      if (at < page.d) continue
    } else if (skip > 0) {
      skip--
      continue
    }
    eligible[at] = pinned ? PIN : ORDINARY
  }
  const positions = select(eligible, offset, limit)
  const selected = Array.from(positions.subarray(HEADER, HEADER + positions[0]), at => ordered[at])
  let cursor: string | undefined
  if (canPage && selected.length && positions[2]) {
    const d = add(page.d, offset + selected.length)
    if (!positional || d < RESULT_WINDOW)
      cursor = nextCursor(page, d, positions[1] ? anchorOf(ordered[positions[1] - 1]) : before)
  }
  return { selected, cursor }
}
