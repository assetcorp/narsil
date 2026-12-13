import { multiSearchCore } from '#platform/multi-search-core'
import { compareCodePoints, ErrorCodes, NarsilError } from '#platform/multi-search-host'
import type { FacetResult } from '../types/results'
import type { FacetConfig } from '../types/search'
import { nativeRanks } from './identities'
import { requireBudget } from './independent'
import { add } from './statistics'

function buckets(rows: FacetResult[], config: FacetConfig[string]) {
  const keys = new Map<string, number>()
  let length = rows.length
  for (const row of rows) {
    for (const value of Object.keys(row.values)) {
      requireBudget(++length)
      if (!keys.has(value)) keys.set(value, keys.size)
    }
  }
  const labels = [...keys.keys()]
  const bound = labels.length
  const ascending = config?.sort === 'asc'
  const limit = config?.limit !== undefined && config.limit > 0 ? Math.min(Math.floor(config.limit), bound) : bound
  const native = multiSearchCore()
  const ranks = native?.mergeWideFacets && nativeRanks(labels.map(id => ({ id, source: { index: '' } })))
  const counts = ranks ? new BigUint64Array(length) : undefined
  const ids = ranks ? new Uint32Array(length) : undefined
  const sums = new Float64Array(bound + 1)
  let at = 0
  function include(key: number, value: number) {
    if (ids && counts) {
      ids[at] = key
      counts[at++] = BigInt(add(0, value))
    } else sums[key] = add(sums[key], value)
  }
  for (const row of rows) {
    include(bound, row.errorBound)
    for (const [label, value] of Object.entries(row.values)) {
      const key = keys.get(label)
      if (key !== undefined) include(key, value)
    }
  }
  let order: Uint32Array
  if (native?.mergeWideFacets && ids && counts && ranks) {
    order = new Uint32Array(limit)
    const totals = new BigUint64Array(bound + 1)
    const status = native.mergeWideFacets(ids, counts, ranks, ascending, order, totals)
    if (status !== 0)
      throw new NarsilError(
        status === -3 ? ErrorCodes.SEARCH_TOTAL_OVERFLOW : ErrorCodes.TOO_MANY_REQUESTS,
        'Cannot combine facet counts',
        { status },
      )
    for (let i = 0; i < totals.length; i++) sums[i] = Number(totals[i])
  } else {
    order = Uint32Array.from(labels, (_, i) => i)
    order.sort((a, b) => (ascending ? sums[a] - sums[b] : sums[b] - sums[a]) || compareCodePoints(labels[a], labels[b]))
    let largest = 0
    for (let i = limit; i < order.length; i++) largest = Math.max(largest, sums[order[i]])
    sums[bound] = add(sums[bound], largest)
  }
  const values: Record<string, number> = Object.create(null)
  for (let i = 0; i < limit; i++) values[labels[order[i]]] = sums[order[i]]
  return { values, count: limit, errorBound: sums[bound] }
}

export function mergeFacets(sources: Record<string, FacetResult>[], config: FacetConfig) {
  const fields = new Map<string, FacetResult[]>()
  let entries = 0
  for (const source of sources)
    for (const [field, result] of Object.entries(source)) {
      entries += result.count
      requireBudget(entries)
      const rows = fields.get(field) ?? []
      rows.push(result)
      fields.set(field, rows)
    }
  return Object.fromEntries([...fields].map(([field, rows]) => [field, buckets(rows, config[field])]))
}
