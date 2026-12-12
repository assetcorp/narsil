import {
  answerFromOneState,
  compareCodePoints,
  ErrorCodes,
  flattenSchema,
  generateId,
  indexFolds,
  loadFoldingForQuery,
  loadMessagePackForStoredValues,
  loadQueryCode,
  loadResolveVectorText,
  NarsilError,
  normalizeSort,
  requireKnownMode,
  resolveProjection,
  validQueryParams,
} from '#platform/multi-search-host'
import type { EngineCore } from '../engine/core'
import type { SearchTry } from '../engine/query/state'
import type { NarsilConfig } from '../types/config'
import type { MergedSearch, MergeOptions, MergeTarget } from '../types/multi-search'
import type { QueryParams } from '../types/search'
import { incompatible, invalid } from './request'

const identities = new WeakMap<object, string>()

function identity(entry: object) {
  let id = identities.get(entry)
  if (id === undefined) {
    id = generateId()
    identities.set(entry, id)
  }
  return id
}

function badField(field: string): never {
  throw new NarsilError(ErrorCodes.SEARCH_INVALID_FIELD, `Incompatible or ambiguous field ${field}`)
}

async function prepare(
  core: EngineCore,
  target: MergeTarget,
  position: number,
  merge: MergeOptions,
  signal: AbortSignal,
  cache: Map<object, Map<string, NonNullable<QueryParams['vector']>['value']>>,
) {
  const { index, fieldMap = {} } = target
  const entry = core.requireIndex(index)
  let query: QueryParams = target.query
  requireKnownMode(query)
  const { vector, term } = query
  if (term !== undefined && typeof term !== 'string') invalid('Expected a string search term')
  if (vector?.text !== undefined) {
    const adapter = entry.embeddingAdapter
    const values = adapter && cache.get(adapter)
    const saved = values?.get(vector.text)
    if (saved !== undefined && vector.value === undefined) {
      const { text: _, ...settings } = vector
      query = { ...query, vector: { ...settings, value: saved } }
    } else {
      query = await (await loadResolveVectorText()).resolveVectorText(
        query,
        adapter,
        signal,
        entry.embeddingAdapterName,
      )
      if (adapter) {
        const map = values ?? new Map()
        map.set(vector.text, query.vector?.value)
        cache.set(adapter, map)
      }
    }
  }
  const usesVector = query.mode === 'vector' || query.mode === 'hybrid' || query.vector !== undefined
  const keyword = !usesVector || query.mode === 'hybrid' || Boolean(query.term?.trim())
  if (usesVector && !query.vector?.value) incompatible('A vector ranking needs a query vector')
  const shared = keyword && merge.ranking !== 'rank' && !merge.sort
  if (shared && query.scoring !== undefined && query.scoring !== 'dfs') incompatible('Shared scores require DFS')
  const local = (path: string) => (Object.hasOwn(fieldMap, path) ? fieldMap[path] : path)
  const reverse = new Map(Object.entries(fieldMap).map(([field, path]) => [path, field]))
  const common = (path: string) => reverse.get(path) ?? path
  const schema = flattenSchema(entry.config.schema)
  const seen = new Set<string>()
  for (const name of Object.keys(schema)) {
    if (seen.has(common(name)) || local(common(name)) !== name) badField(name)
    seen.add(common(name))
  }
  const sort =
    merge.sort === undefined
      ? undefined
      : normalizeSort(merge.sort).map(field => ({ ...field, field: local(field.field) }))
  const facets =
    merge.facets === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(merge.facets).map(([name, value]) => [local(name), { ...value, limit: undefined }]),
        )
  const group = merge.group === undefined ? undefined : { fields: merge.group.fields.map(local) }
  const params = { ...query, sort, facets, group }
  await loadQueryCode(params)
  await loadFoldingForQuery(query.term, query.exact, entry.config.foldMarks, entry.language)
  await loadMessagePackForStoredValues(params, entry.config)
  const projection = resolveProjection(query.document, entry.config)
  return {
    index,
    position,
    entry,
    core,
    identity: entry.indexUuid ?? identity(entry),
    target,
    query: validQueryParams(params, entry.config),
    keyword,
    usesVector,
    shared,
    schema,
    common,
    local,
    projection,
    folds: indexFolds(entry.config.foldMarks, entry.language),
  }
}
export type Prepared = Awaited<ReturnType<typeof prepare>>
export type Target = Prepared & {
  lockOrder: number
  permittedPins?: Set<string>
  manager: ReturnType<EngineCore['requireManager']>
  state: SearchTry
  outside: <T>(action: () => Promise<T>) => Promise<T>
  stale: boolean
  partitionCount?: number
  indexBm25?: import('../types/schema').BM25Params
  fetch?: (ids: string[], required: boolean, fields?: string[]) => Promise<void>
  scores?: Map<string, import('../types/results').ScoreComponents>
  reads?: Pick<SearchTry['pin'], 'has' | 'get' | 'getRef' | 'fieldValues' | 'storedFields' | 'sortValues'>
}

function checkFields(targets: Prepared[], merge: MergeOptions) {
  const paths = [
    ...normalizeSort(merge.sort).map(f => f.field),
    ...Object.keys(merge.facets ?? {}),
    ...(merge.group?.fields ?? []),
    ...(Array.isArray(merge.rerank?.fields) ? merge.rerank.fields : []),
  ]
  for (const field of paths) {
    if (typeof field !== 'string') continue
    const types = new Set<string>()
    for (const target of targets) {
      const path = target.local(field)
      if (target.common(path) !== field) badField(field)
      const type = target.schema[path]
      if (type) types.add(type.split(':')[0])
    }
    if (types.size > 1) badField(field)
  }
}

function adapterForField(target: Prepared) {
  const field = target.query.vector?.field
  const mapping = target.entry.config.embedding?.fields
  if (field && mapping && Object.hasOwn(mapping, field)) return target.entry.embeddingAdapter
  return undefined
}

function checkSpaces(targets: Prepared[], spaces: NarsilConfig['vectorSpaces']) {
  let reference: Prepared | undefined
  const space = (t: Prepared) => {
    const fields = spaces && Object.hasOwn(spaces, t.index) ? spaces[t.index] : undefined
    const field = t.query.vector?.field
    return fields && field && Object.hasOwn(fields, field) ? fields[field] : undefined
  }
  for (const target of targets) {
    if (!target.usesVector) continue
    if (!reference) {
      reference = target
      continue
    }
    const a = reference.query.vector
    const b = target.query.vector
    const left = space(reference)
    const right = space(target)
    const sameSpace =
      left !== undefined || right !== undefined
        ? typeof left === 'string' && left.trim().length > 0 && left === right
        : adapterForField(reference) != null && adapterForField(reference) === adapterForField(target)
    if (
      !sameSpace ||
      !a?.value ||
      !b?.value ||
      (a.metric ?? 'cosine') !== (b.metric ?? 'cosine') ||
      a.value.length !== b.value.length ||
      a.value.some((value, at) => Math.fround(value) !== Math.fround(b.value?.[at] ?? NaN))
    )
      incompatible('Vector scores need the same vector, metric, and embedding space')
  }
}

export async function withTargets<T>(
  core: EngineCore,
  request: MergedSearch,
  spaces: NarsilConfig['vectorSpaces'],
  signal: AbortSignal,
  work: (targets: Target[]) => Promise<T>,
  placement?: Map<string, { name: string; identity: string; core: EngineCore; partitionCount: number }>,
): Promise<T> {
  const prepared: Prepared[] = []
  const cache = new Map()
  const merge = request.merge ?? {}
  if (core.pluginRegistry.hasHooks('beforeSearch')) {
    for (const item of request.searches) {
      signal.throwIfAborted()
      await core.pluginRegistry.runHook('beforeSearch', { indexName: item.index, params: item.query })
    }
  }
  for (const [at, item] of request.searches.entries()) {
    signal.throwIfAborted()
    const source = placement?.get(item.index)
    const target = await prepare(
      source?.core ?? core,
      source ? { ...item, index: source.name } : item,
      at,
      merge,
      signal,
      cache,
    )
    if (source) {
      target.index = item.index
      target.target = item
      target.identity = source.identity
    }
    prepared.push(target)
  }
  if (new Set(prepared.map(t => t.identity)).size !== prepared.length) invalid('Repeated index identity')
  checkFields(prepared, merge)
  if (merge.ranking !== 'rank' && !merge.sort) checkSpaces(prepared, spaces)
  const ordered = prepared
    .slice()
    .sort((a, b) =>
      compareCodePoints(placement?.get(a.index)?.name ?? a.index, placement?.get(b.index)?.name ?? b.index),
    )
  const targets: Target[] = []
  async function enter(at: number): Promise<T> {
    signal.throwIfAborted()
    if (at === ordered.length) return work(targets)
    const item = ordered[at]
    const source = placement?.get(item.index)
    const owner = source?.core ?? core
    const name = source?.name ?? item.index
    let release: (() => void) | undefined = await owner.indexState.acquire(name)
    try {
      if (owner.requireIndex(name) !== item.entry)
        throw new NarsilError(ErrorCodes.MULTI_SEARCH_NOT_READY, 'The index changed during preparation')
      const manager = owner.requireManager(name)
      return await answerFromOneState(
        manager,
        async state => {
          targets[item.position] = {
            ...item,
            lockOrder: at,
            manager,
            state,
            async outside(action) {
              release?.()
              release = undefined
              const answer = await action()
              release = await owner.indexState.acquire(name)
              if (owner.executor.getManager(name) !== manager)
                throw new NarsilError(ErrorCodes.SEARCH_STATE_MOVED, 'An index changed while reranking')
              return answer
            },
            stale: owner.analysisRebuild.isStale(name),
            partitionCount: source?.partitionCount,
          }
          if (source) state.releaseRetrieval()
          return enter(at + 1)
        },
        signal,
      )
    } finally {
      release?.()
    }
  }
  return enter(0)
}
