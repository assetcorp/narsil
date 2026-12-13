import { ErrorCodes, NarsilError, validateIndexName } from '#platform/multi-search-host'
import type { BM25FieldParams } from '../types/bm25'
import type { IndependentSearch, MergedSearch, MergeOptions, MergeTarget } from '../types/multi-search'
import type { FacetConfig, QueryParams, SortField } from '../types/search'
import { MAX_RANK_CONSTANT, MAX_SEARCHES } from './constants'
import { checkInput } from './size'

export type Request = IndependentSearch | MergedSearch

const options = {
  term: 'target',
  fields: 'target',
  filters: 'target',
  boost: 'target',
  bm25: 'target',
  scoring: 'target',
  minScore: 'target',
  termMatch: 'target',
  tolerance: 'target',
  prefixLength: 'target',
  prefix: 'target',
  partialWords: 'target',
  exact: 'target',
  highlight: 'target',
  mode: 'target',
  vector: 'target',
  includeScoreComponents: 'target',
  document: 'target',
  facets: 'merge',
  sort: 'merge',
  group: 'merge',
  limit: 'merge',
  offset: 'merge',
  searchAfter: 'merge',
  pinned: 'merge',
  hybrid: 'merge',
  rerank: 'merge',
  includeScores: 'merge',
} satisfies { [K in keyof QueryParams]-?: K extends keyof MergeOptions ? 'merge' : 'target' }

export function invalid(message: string): never {
  throw new NarsilError(ErrorCodes.CONFIG_INVALID, message)
}
export function incompatible(message: string): never {
  throw new NarsilError(ErrorCodes.SEARCH_INVALID_MODE, message)
}

function object(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  )
    invalid(`${label} must be an object`)
}
function clean<T extends object>(value: T, allowed: readonly string[], label: string): T {
  object(value, label)
  const entries = Object.entries(value)
  for (const [key] of entries) if (!allowed.includes(key)) invalid(`Unknown ${label} option ${key}`)
  return Object.fromEntries(entries.filter(([, v]) => v != null)) as T
}
const keys = Object.keys(options) as (keyof QueryParams)[]
const local = keys.filter(key => options[key] === 'target')
const globalKeys = [...keys.filter(key => options[key] === 'merge'), 'ranking', 'k']
function members<T>() {
  return <K extends readonly (keyof T)[]>(...keys: K & (Exclude<keyof T, K[number]> extends never ? unknown : never)) =>
    keys
}
type Setting<K extends keyof QueryParams> = Extract<QueryParams[K], object>
const nested = {
  vector: members<Setting<'vector'>>()('field', 'text', 'value', 'efSearch', 'metric', 'similarity', 'oversample'),
  highlight: members<Setting<'highlight'>>()('fields', 'preTag', 'postTag', 'maxSnippetLength'),
  document: members<Setting<'document'>>()('include', 'exclude', 'vectors'),
  bm25: members<Setting<'bm25'>>()('k1', 'b', 'fields'),
  group: members<Setting<'group'>>()('fields', 'limit', 'maxPerGroup', 'reduce'),
  hybrid: members<Setting<'hybrid'>>()('k', 'depth', 'strategy', 'alpha'),
  rerank: members<Setting<'rerank'>>()('adapter', 'fields', 'query', 'window'),
}
function settings<T extends QueryParams>(params: T, merged: boolean): T {
  for (const [key, allowed] of Object.entries(nested)) {
    const value = Reflect.get(params, key)
    if (value === undefined || (key === 'document' && typeof value === 'boolean')) continue
    object(value, key)
    Reflect.set(params, key, clean(value, allowed, key))
  }
  if (params.term !== undefined && typeof params.term !== 'string') invalid('Expected a string search term')
  if (
    params.fields !== undefined &&
    (!Array.isArray(params.fields) || params.fields.some(field => typeof field !== 'string'))
  )
    invalid('Expected a list of search fields')
  if (
    params.highlight !== undefined &&
    (!Array.isArray(params.highlight.fields) || params.highlight.fields.some(field => typeof field !== 'string'))
  )
    invalid('Expected a list of highlight fields')
  if (
    params.vector?.value !== undefined &&
    !Array.isArray(params.vector.value) &&
    !(params.vector.value instanceof Float32Array)
  )
    invalid('Expected a query vector')
  if (params.bm25?.fields !== undefined) {
    object(params.bm25.fields, 'bm25.fields')
    params.bm25.fields = Object.fromEntries(
      Object.entries(params.bm25.fields).map(([field, pair]) => [
        field,
        clean(pair, members<BM25FieldParams>()('k1', 'b'), 'bm25.fields'),
      ]),
    )
  }
  if (params.group !== undefined) {
    if (!Array.isArray(params.group.fields) || params.group.fields.some(field => typeof field !== 'string'))
      invalid('Group fields must be a list of field paths')
    if (params.group.reduce !== undefined) {
      const reduce = clean(
        params.group.reduce,
        members<NonNullable<Setting<'group'>['reduce']>>()('reducer', 'initialValue'),
        'group.reduce',
      )
      if (typeof reduce.reducer !== 'function' || typeof reduce.initialValue !== 'function')
        invalid('A group reducer needs both functions')
    }
  }
  if (params.pinned !== undefined) {
    if (!Array.isArray(params.pinned)) invalid('Expected a list of pins')
    params.pinned = params.pinned.map(pin =>
      clean(
        pin,
        merged
          ? members<NonNullable<MergeOptions['pinned']>[number]>()('index', 'docId', 'position')
          : members<Setting<'pinned'>[number]>()('docId', 'position'),
        'pinned',
      ),
    )
  }
  if (Array.isArray(params.sort))
    params.sort = params.sort.map(field => clean(field, members<SortField>()('field', 'direction', 'mode'), 'sort'))
  if (params.facets !== undefined) {
    object(params.facets, 'facets')
    params.facets = Object.fromEntries(
      Object.entries(params.facets).map(([field, config]) => {
        const facet = clean(config, members<FacetConfig[string]>()('sort', 'ranges', 'limit'), 'facet')
        if (facet.ranges !== undefined) {
          if (!Array.isArray(facet.ranges)) invalid('Expected a list of facet ranges')
          facet.ranges = facet.ranges.map(range =>
            clean(range, members<NonNullable<FacetConfig[string]['ranges']>[number]>()('from', 'to'), 'range'),
          )
        }
        return [field, facet]
      }),
    )
  }
  return params
}
export function localQuery(params: QueryParams, merged: boolean): QueryParams {
  return settings(clean(params, merged ? local : keys, 'query'), false)
}
export function readRequest(value: Request): Request {
  const request = clean(value, ['mode', 'searches', 'merge'], 'multi-search')
  const { mode, searches } = request
  if (!Array.isArray(searches) || !searches.length || searches.length > MAX_SEARCHES)
    invalid(`Expected between 1 and ${MAX_SEARCHES} searches`)
  if (mode !== undefined && mode !== 'merged' && mode !== 'independent') invalid('Invalid multi-search mode')
  checkInput(request)
  const items = Array.from(searches, (entry: MergeTarget) => {
    const target = clean(entry, ['index', 'query', 'fieldMap', 'weight'], 'search')
    validateIndexName(target.index)
    object(target.query, 'query')
    if (mode !== 'merged' && (target.fieldMap !== undefined || target.weight !== undefined))
      invalid('Only a merged search accepts fieldMap and weight')
    return target
  })
  if (request.mode !== 'merged') {
    if ('merge' in request) invalid('Only a merged search accepts merge')
    return { mode: 'independent', searches: items }
  }
  const merge = settings(clean(request.merge ?? {}, globalKeys, 'merge'), true)
  const indexes = new Set<string>()
  if (merge.ranking !== undefined && merge.ranking !== 'score' && merge.ranking !== 'rank') invalid('Unknown ranking')
  if (
    merge.k !== undefined &&
    (merge.ranking !== 'rank' || !Number.isInteger(merge.k) || merge.k < 1 || merge.k > MAX_RANK_CONSTANT)
  )
    invalid('Rank order requires a positive 32-bit integer for k')
  for (const item of items) {
    if (indexes.has(item.index)) invalid('A merged search requires distinct indexes')
    indexes.add(item.index)
    if (item.weight !== undefined && (merge.ranking !== 'rank' || !Number.isFinite(item.weight) || item.weight <= 0))
      invalid('Only rank order accepts a positive weight')
    if (item.fieldMap !== undefined) {
      object(item.fieldMap, 'fieldMap')
      const mapped = new Set<string>()
      for (const [field, path] of Object.entries(item.fieldMap)) {
        if (!field || typeof path !== 'string' || !path || mapped.has(path))
          throw new NarsilError(ErrorCodes.SEARCH_INVALID_FIELD, 'Invalid or ambiguous field mapping')
        mapped.add(path)
      }
    }
    item.query = localQuery(item.query, true)
  }
  for (const pin of merge.pinned ?? [])
    if (
      !indexes.has(pin.index) ||
      typeof pin.docId !== 'string' ||
      !Number.isSafeInteger(pin.position) ||
      pin.position < 0
    )
      invalid('Invalid indexed pin')
  return { mode: 'merged', searches: items, merge }
}
