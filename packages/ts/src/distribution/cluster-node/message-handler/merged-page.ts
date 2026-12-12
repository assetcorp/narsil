import { type ComparableSortValue, compareCodePoints, toComparableSortValue } from '../../../core/ordering'
import { compareScores } from '../../../core/ordering/scores'
import { requireLoadedOptionalReads } from '../../../engine/optional-reads-code'
import { fieldOrder } from '../../../multi-search/identities'
import { invalid } from '../../../multi-search/request'
import type { StatePin } from '../../../partitioning/manager/state-pins'
import { oversampledShardSize } from '../../../search/oversample'
import type { SortField } from '../../../types/search'
import { isRecord } from '../../query/validators/common'
import type { WireGroupConfig } from '../../transport/types'

interface Entry {
  docId: string
  score: number
  sortValues: ComparableSortValue[] | null
}

export function mergedPage(
  rows: Entry[],
  fields: readonly SortField[],
  after: unknown,
  limit: number,
  group: WireGroupConfig | null,
  pin: StatePin,
) {
  const directions = fields.map(f => f.direction)
  if (fields.length) {
    const { compareComparableKeys } = requireLoadedOptionalReads()
    const positions = fieldOrder(
      rows,
      directions,
      row => row.sortValues ?? [],
      row => ({ id: row.docId, source: { index: '' } }),
    )
    if (positions) rows = Array.from(positions, at => rows[at])
    else
      rows.sort(
        (a, b) =>
          compareComparableKeys(a.sortValues ?? [], b.sortValues ?? [], directions) ||
          compareCodePoints(a.docId, b.docId),
      )
  }
  const candidates = page(rows, fields, after, limit, directions)
  if (!group) return { candidates, groups: null }
  const { applyGrouping } = requireLoadedOptionalReads()
  const byId = new Map(rows.map(row => [row.docId, row]))
  const grouped = applyGrouping(
    rows.map(row => ({ id: row.docId, score: row.score, document: {} })),
    {
      ...group,
      limit: group.limit === null ? undefined : oversampledShardSize(group.limit),
    },
    {
      ordered: true,
      idRanks: Uint32Array.from(rows, (_, i) => i),
      document: id => pin.get(id),
      storedFields: (id, paths) => pin.storedFields(id, paths),
      fieldValues: (id, paths) => pin.fieldValues(id, paths),
    },
  )
  const groups = grouped.map(({ values, hits }) => ({
    values,
    scored: hits.map(hit => byId.get(hit.id) ?? invalid('Unknown group member')),
  }))
  return { candidates, groups }
}

function page(
  rows: Entry[],
  fields: readonly SortField[],
  after: unknown,
  limit: number,
  directions: SortField['direction'][],
) {
  if (after === undefined) return rows.slice(0, limit)
  if (
    !isRecord(after) ||
    typeof after.docId !== 'string' ||
    !after.docId ||
    typeof after.includeEqual !== 'boolean' ||
    Object.keys(after).length !== 3
  )
    invalid('Invalid merged search anchor')
  const { docId, includeEqual, score, sortValues } = after
  let compare: (row: Entry) => number
  if (fields.length) {
    if (
      !Array.isArray(sortValues) ||
      sortValues.length !== fields.length ||
      sortValues.some(value => value !== toComparableSortValue(value))
    )
      invalid('Invalid sort anchor')
    const { compareComparableKeys } = requireLoadedOptionalReads()
    const values = sortValues.map(toComparableSortValue)
    compare = row => compareComparableKeys(row.sortValues ?? [], values, directions)
  } else {
    if (typeof score !== 'number') invalid('Invalid score anchor')
    compare = row => compareScores(row.score, score)
  }
  let lo = 0,
    hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const order = compare(rows[mid]) || compareCodePoints(rows[mid].docId, docId)
    if (order < 0 || (order === 0 && !includeEqual)) lo = mid + 1
    else hi = mid
  }
  return rows.slice(lo, lo + limit)
}
