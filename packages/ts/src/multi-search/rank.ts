import {
  broadcastStatsFor,
  compareCodePoints,
  compareScores,
  ErrorCodes,
  fanOutQuery,
  importOptionalReads,
  lazyQueryBinding,
  mergeEntries,
  NarsilError,
  normalizeSort,
  phraseReadinessOf,
  requireLoadedVectorCode,
  requireUsablePhrases,
  requireVectorSearchable,
  scoringConfigFor,
  searchOptionsFor,
  sortModesOf,
  vectorQueryHost,
} from '#platform/multi-search-host'
import type { ComparableSortValue } from '../core/ordering'
import type { SearchPatternWork } from '../core/pattern-index/work-meter'
import type { SearchContext } from '../engine/query/shared'
import type { FanOutResult } from '../partitioning/fan-out'
import { DEFAULT_RANK_CONSTANT, HYBRID_RESCORE_WINDOW, RESULT_WINDOW } from '../search/constants'
import type { GlobalStatistics } from '../types/internal'
import type { MergeOptions } from '../types/multi-search'
import type { FacetResult, Hit } from '../types/results'
import type { Anchor } from './cursor'
import { fieldOrder, nativeDistinct, nativeFusion, nativeRanks, nativeWeighted } from './identities'
import { requireBudget } from './independent'
import { statistics, sumCounts, weights } from './statistics'
import type { Target } from './targets'

export interface Candidate extends Hit {
  source: Target
  key?: ComparableSortValue[]
}
export function identity(hit: Candidate) {
  return JSON.stringify([hit.id, hit.source.index])
}
export function compareIdentity(a: Candidate, b: Candidate) {
  return compareCodePoints(a.id, b.id) || compareCodePoints(a.source.index, b.source.index)
}
export function anchorOf(hit: Candidate): Anchor {
  return { i: hit.source.position, a: hit.id, ...(hit.key ? { k: hit.key } : { s: hit.score ?? 0 }) }
}
export async function orderOf(merge: MergeOptions) {
  const directions = normalizeSort(merge.sort).map(f => f.direction)
  const sorted = merge.sort ? (await importOptionalReads()).compareComparableKeys : undefined
  return (a: Candidate, b: Candidate) =>
    (sorted ? sorted(a.key ?? [], b.key ?? [], directions) : compareScores(a.score ?? 0, b.score ?? 0)) ||
    compareIdentity(a, b)
}

function candidates(t: Target, result: FanOutResult) {
  const q = t.query
  const fields = normalizeSort(q.sort)
  const paths = fields.map(f => f.field)
  const types = paths.map(path => t.schema[path])
  const modes = sortModesOf(fields)
  return result.scored.map(
    (entry): Candidate => ({
      source: t,
      id: entry.docId,
      document: {},
      score: entry.score,
      ...(q.sort ? { key: (t.reads ?? t.state.pin).sortValues(entry.docId, paths, types, modes) } : {}),
      ...(q.includeScoreComponents
        ? {
            scoreComponents: {
              termFrequencies: entry.termFrequencies,
              fieldLengths: entry.fieldLengths,
              idf: entry.idf,
            },
          }
        : {}),
    }),
  )
}

export async function retrieve(
  t: Pick<Target, 'manager' | 'state' | 'index' | 'query' | 'core' | 'indexBm25'>,
  vector: boolean,
  limit: number,
  merge: MergeOptions,
  stats: GlobalStatistics | undefined,
  patternWork: SearchPatternWork,
  partitionIds?: number[],
) {
  const { manager, state, index, query } = t
  const limitBeforeLookahead = Math.max(0, limit - 1)
  const context: SearchContext = {
    manager,
    indexName: index,
    partitionIds,
    pin: state.pin,
    turns: state,
    language: manager.language,
    config: manager.config,
    cursorBinding: lazyQueryBinding(query),
    indexBm25: t.indexBm25,
    requirePhraseReady: phraseReadinessOf(t.core, index, manager.config),
    broadcastStats: broadcastStatsFor(t.core, undefined),
    patternWork,
    rescoreWindow: merge.hybrid?.depth === undefined ? undefined : HYBRID_RESCORE_WINDOW,
  }
  if (vector) {
    requireVectorSearchable(query, context, true)
    const clause = query.vector
    const params =
      clause && query.minScore !== undefined
        ? { ...query, vector: { ...clause, similarity: Math.max(query.minScore, clause.similarity ?? -Infinity) } }
        : query
    return requireLoadedVectorCode().executeVectorSearch(
      vectorQueryHost,
      params,
      context,
      Math.min(limitBeforeLookahead, RESULT_WINDOW),
      0,
    )
  }
  const { vector: _, ...params } = query
  const positional = merge.ranking === 'rank' || merge.rerank !== undefined || merge.hybrid !== undefined
  const request = {
    ...params,
    mode: 'fulltext' as const,
    limit: limitBeforeLookahead,
    searchAfter: positional ? undefined : merge.searchAfter,
    pinned: merge.pinned?.length ? merge.pinned : undefined,
  }
  requireUsablePhrases(request, context)
  const scoring = stats
    ? { scoringMode: 'broadcast' as const, globalStats: stats, partitionIds }
    : scoringConfigFor(request, context)
  const options = searchOptionsFor(request, context)
  const workers = t.core.orchestrator
  if (
    partitionIds === undefined &&
    workers.hasWorkerPool() &&
    !request.group &&
    !request.sort &&
    !request.pinned &&
    !request.searchAfter
  ) {
    const answer = await workers.searchViaWorker(
      index,
      { ...request, scoring: scoring.scoringMode },
      scoring.globalStats,
      partitionIds,
      patternWork,
      options.bm25Params,
    )
    state.afterYield()
    if (answer) return answer
  }
  return fanOutQuery(manager, request, manager.language, manager.schema, scoring, options)
}

export function restrictPins(targets: Target[], merge: MergeOptions, work: SearchPatternWork, ranked: Candidate[]) {
  if (!merge.pinned?.length) return
  for (const t of targets) {
    if (!t.query.filters) continue
    const pins = merge.pinned.filter(pin => pin.index === t.index)
    if (!pins.length) continue
    if (t.reads) {
      t.permittedPins = new Set(ranked.filter(hit => hit.source === t).map(hit => hit.id))
      continue
    }
    const { manager, state } = t
    const subsets = vectorQueryHost.filteredSearchOf(t.query, {
      manager,
      config: manager.config,
      language: manager.language,
      indexName: t.index,
      cursorBinding: lazyQueryBinding(t.query),
      pin: state.pin,
      turns: state,
      patternWork: work,
    })
    t.permittedPins = new Set()
    for (const pin of pins) {
      for (const { owner, bits } of subsets?.first ?? []) {
        const id = owner.docStore.getInternalId(pin.docId)
        if (id !== undefined && bits[id >>> 5] & (1 << (id & 31))) {
          t.permittedPins.add(pin.docId)
          break
        }
      }
    }
  }
}

export async function rankings(
  targets: Target[],
  merge: MergeOptions,
  limit: number,
  work: SearchPatternWork,
  _anchor?: Anchor,
) {
  const stats = statistics(targets)
  for (const [target, row] of stats) {
    if (target.target.fieldMap)
      row.commonFields = new Map(Object.entries(target.target.fieldMap).map(([field, path]) => [path, field]))
  }
  return combineRankings(targets, merge, (t, semantic) => retrieve(t, semantic, limit, merge, stats.get(t), work))
}
export async function combineRankings(
  targets: Target[],
  merge: MergeOptions,
  read: (t: Target, semantic: boolean) => Promise<FanOutResult>,
): Promise<{
  text: Candidate[]
  vector: Candidate[]
  groupRows?: Candidate[]
  count: number
  exact: boolean
  facets: Array<Record<string, FacetResult>>
  order: (a: Candidate, b: Candidate) => number
}> {
  const text: Candidate[][] = []
  const vector: Candidate[][] = []
  const facets: Array<Record<string, FacetResult>> = []
  const order = await orderOf(merge)
  const counts: number[] = []
  let exact = true
  let size = 0
  for (const t of targets) {
    for (const semantic of [false, true]) {
      if (semantic ? !t.usesVector : !t.keyword) continue
      if (!t.reads) t.state.afterYield()
      const answer = await read(t, semantic)
      size += answer.scored.length
      requireBudget(size)
      counts.push(answer.totalMatched)
      exact &&= answer.matchedExact !== false
      if (answer.facets)
        facets.push(Object.fromEntries(Object.entries(answer.facets).map(([field, data]) => [t.common(field), data])))
      const hits = candidates(t, answer)
      if (semantic) vector.push(hits)
      else text.push(hits)
    }
  }
  const count = sumCounts(counts)
  const combine = (lists: Candidate[][]) => {
    if (merge.ranking === 'rank') {
      const k = merge.k ?? DEFAULT_RANK_CONSTANT
      const weighted = nativeWeighted(lists, k)
      if (weighted) return weighted
      for (const hits of lists) {
        const values = weights(hits.length, hits[0]?.source.target.weight ?? 1, k)
        for (const [i, hit] of hits.entries()) hit.score = values[i]
        if (values.some((score, i) => i > 0 && score === values[i - 1])) hits.sort(order)
      }
    }
    return combineLists(lists, merge, order, size)
  }
  return { text: combine(text), vector: combine(vector), count, exact, facets, order }
}

export function combineLists(
  lists: Candidate[][],
  merge: MergeOptions,
  order: (a: Candidate, b: Candidate) => number,
  size: number,
) {
  if (!merge.sort) return mergeEntries(lists, size, compareIdentity, true, nativeRanks)
  const entries = lists.flat()
  const directions = normalizeSort(merge.sort).map(field => field.direction)
  const positions = fieldOrder(
    entries,
    directions,
    hit => hit.key ?? [],
    hit => hit,
  )
  return positions ? Array.from(positions, at => entries[at]) : entries.sort(order)
}

export function distinctHits(entries: Candidate[]) {
  return nativeDistinct(entries) ?? new Set(entries.map(identity)).size
}

export function fuse(text: Candidate[], vectors: Candidate[], merge: MergeOptions) {
  const code = requireLoadedVectorCode()
  const fusion = code.resolveHybridFusion(merge.hybrid)
  const native = nativeFusion(text, vectors, fusion.strategy === 'rrf' ? 0 : 1, fusion.k, fusion.alpha)
  if (native) return native
  const ids = new Map<string, number>()
  for (const hit of [...text, ...vectors].sort(compareIdentity)) {
    const key = identity(hit)
    if (!ids.has(key)) ids.set(key, ids.size)
  }
  function encoded(hit: Candidate) {
    const rank = ids.get(identity(hit))
    if (rank === undefined) throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Missing fusion identity')
    return { hit, rank, docId: rank.toString().padStart(String(ids.size).length, '0'), score: hit.score }
  }
  return code
    .fuseRankings(
      text.map(encoded),
      vectors.map(encoded),
      fusion.strategy === 'rrf' ? 0 : 1,
      fusion.k,
      fusion.alpha,
      (entry, score) => ({ docId: entry.docId, score, hit: entry.hit }),
    )
    .map(({ hit, score }) => ({ ...hit, score }))
}
