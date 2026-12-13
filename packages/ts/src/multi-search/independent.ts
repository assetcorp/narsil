import { clampLimit, ErrorCodes, isNarsilError, NarsilError } from '#platform/multi-search-host'
import type { IndependentResult, IndependentSearch } from '../types/multi-search'
import type { QueryResult } from '../types/results'
import type { QueryParams } from '../types/search'
import { MAX_ACTIVE_REQUESTS, MAX_CANDIDATES } from './constants'
import { localQuery } from './request'
import { checkResponse } from './size'

const active = new WeakMap<object, number>()

export async function admit<T>(owner: object, action: () => Promise<T>): Promise<T> {
  const count = active.get(owner) ?? 0
  if (count >= MAX_ACTIVE_REQUESTS)
    throw new NarsilError(ErrorCodes.TOO_MANY_REQUESTS, 'Too many concurrent multi-search requests')
  active.set(owner, count + 1)
  try {
    return await action()
  } finally {
    active.set(owner, (active.get(owner) ?? 1) - 1)
  }
}

export function requireBudget(work: number) {
  if (!Number.isSafeInteger(work) || work < 0 || work > MAX_CANDIDATES)
    throw new NarsilError(ErrorCodes.SEARCH_WORK_CAP_EXCEEDED, 'The multi-search request exceeds the candidate budget')
}

function failure(index: string, error: unknown) {
  if (
    !isNarsilError(error) ||
    error.code === ErrorCodes.SEARCH_WORK_CAP_EXCEEDED ||
    error.code === ErrorCodes.TOO_MANY_REQUESTS ||
    error.code === ErrorCodes.SEARCH_TOTAL_OVERFLOW ||
    error.code === ErrorCodes.SEARCH_RESPONSE_TOO_LARGE
  )
    throw error
  const { code, message, details } = error
  return { index, error: { code, message, ...(details && Object.keys(details).length ? { details } : {}) } }
}

function prepare(request: IndependentSearch) {
  let work = 0
  return request.searches.map(({ index, query }) => {
    try {
      const item = localQuery(query, false)
      const units = [item.offset, item.hybrid?.depth, item.rerank?.window]
      if (units.some(v => v !== undefined && typeof v !== 'number'))
        throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Invalid search window')
      work +=
        clampLimit(item.limit) +
        units.reduce<number>((sum, n) => sum + (n && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0), 0)
      requireBudget(work)
      return { index, item }
    } catch (error) {
      return failure(index, error)
    }
  })
}

export async function independent(
  request: IndependentSearch,
  query: (index: string, params: QueryParams) => Promise<QueryResult>,
  signal?: AbortSignal,
): Promise<IndependentResult> {
  const results: IndependentResult['results'] = []
  let bytes = '{"results":[]}'.length
  signal?.throwIfAborted()
  for (const entry of prepare(request)) {
    signal?.throwIfAborted()
    const { index } = entry
    try {
      results.push('error' in entry ? entry : { index, result: await query(index, entry.item) })
    } catch (error) {
      signal?.throwIfAborted()
      results.push(failure(index, error))
    }
    signal?.throwIfAborted()
    bytes = checkResponse(results[results.length - 1], bytes + Number(results.length > 1))
  }
  return { results }
}
