import type { FilterExpression } from '@delali/narsil'
import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import type { IndexLayout } from './layout'
import { requireVector } from './records'
import type { VectorStoreTarget } from './target'

export interface NearestSearch {
  readonly vector: unknown
  readonly limit: number
  readonly filters?: FilterExpression
  readonly includeVector: boolean
  readonly fields: readonly string[]
}

export interface NearestHit {
  readonly id: string
  readonly score: number
  readonly fields: Record<string, unknown>
  readonly vector?: number[]
}

export function requireLimit(value: unknown, name: string): number {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value
  throw new NarsilError(ErrorCodes.CONFIG_INVALID, `${name} has to be a whole number above 0`, {
    [name]: String(value),
  })
}

export async function searchNearest(
  target: VectorStoreTarget,
  layout: IndexLayout,
  search: NearestSearch,
): Promise<NearestHit[]> {
  const vector = requireVector(search.vector, layout, 'The query vector')
  const include = search.includeVector ? [...search.fields, layout.vectorField] : [...search.fields]
  const result = await target.query(layout.indexName, {
    mode: 'vector',
    vector: { field: layout.vectorField, value: vector, metric: layout.narsilMetric },
    limit: search.limit,
    filters: search.filters,
    document: { include, vectors: search.includeVector },
  })
  return result.hits.map(hit => {
    const fields: Record<string, unknown> = {}
    for (const field of search.fields) {
      if (Object.hasOwn(hit.document, field)) fields[field] = hit.document[field]
    }
    const stored = hit.document[layout.vectorField]
    const found = Array.isArray(stored) || stored instanceof Float32Array
    return {
      id: hit.id,
      score: hit.score ?? 0,
      fields,
      ...(search.includeVector && found ? { vector: Array.from(stored as ArrayLike<number>) } : {}),
    }
  })
}
