import { type ComparableSortValue, compareCodePoints, toComparableSortValue } from '../../../core/ordering'
import { cloneProjected } from '../../../core/projection'
import { documentStoredFields } from '../../../core/stored-values/references'
import { ErrorCodes, NarsilError } from '../../../errors'
import type { Anchor } from '../../../multi-search/cursor'
import { mergeFacets } from '../../../multi-search/facets'
import { type Candidate, combineLists, combineRankings, type rankings } from '../../../multi-search/rank'
import { add, statistics, sumCounts } from '../../../multi-search/statistics'
import type { Target } from '../../../multi-search/targets'
import { type FanOutResult, kWayMerge } from '../../../partitioning/fan-out'
import { documentFieldValues, documentSortValues } from '../../../partitioning/manager/state-pins'
import { HYBRID_RESCORE_WINDOW } from '../../../search/constants'
import { oversampledShardSize } from '../../../search/oversample'
import type { GlobalStatistics, ScoredDocument } from '../../../types/internal'
import type { MergeOptions } from '../../../types/multi-search'
import type { FacetResult, ScoreComponents } from '../../../types/results'
import type { AnyDocument } from '../../../types/schema'
import { validateFetchResultPayload, validateSearchResultPayload, validateStatsResultPayload } from '../../query/codec'
import { MAX_LIMIT, SEARCH_CONTEXT_KEEP_ALIVE_MS } from '../../query/constants'
import { DEFAULT_QUERY_CONFIG } from '../../query/types'
import { isRecord } from '../../query/validators/common'
import type { ScoredEntry, StatsResultPayload } from '../../transport/types'
import { FETCH_GROUP_DOCUMENT_IDS } from '../constants'
import { resolvePartitionId } from '../write-routing'
import { type Exchange, malformed, type Source, verified } from './multi-exchange'

import { weightMembers } from './multi-groups'

function cachedReads(
  docs: Map<string, AnyDocument>,
  sortKeys: Map<string, ComparableSortValue[]>,
): NonNullable<Target['reads']> {
  return {
    has: id => docs.has(id),
    get(id, projection) {
      const ref = docs.get(id)
      return ref && cloneProjected(ref, projection)
    },
    getRef: id => docs.get(id),
    fieldValues(id, paths) {
      const ref = docs.get(id)
      return ref && documentFieldValues(ref, paths)
    },
    storedFields: (id, paths) => documentStoredFields(docs.get(id), paths),
    sortValues: (id, paths, _, modes) => sortKeys.get(id) ?? documentSortValues(docs.get(id), paths, modes),
  }
}

function checkStats(row: StatsResultPayload) {
  if (!Number.isSafeInteger(row.totalDocuments)) malformed()
  for (const n of Object.values(row.docFrequencies))
    if (!Number.isSafeInteger(n) || n < 0 || n > row.totalDocuments) malformed()
  for (const n of Object.values(row.totalFieldLengths)) if (!Number.isSafeInteger(n) || n < 0) malformed()
}

async function collect(io: Exchange, all: Map<Target, Source[]>) {
  const collected = new Map<Target, StatsResultPayload[]>()
  const tokens = new Set<string>()
  for (const [target, sources] of all) {
    const rows: StatsResultPayload[] = []
    for (const source of sources) {
      const collectStats = target.keyword && source.params.scoring === 'dfs'
      const body = await io.send(source, 'open', {
        params: source.params,
        fieldMap: target.target.fieldMap ?? {},
        collectStats,
        keepAliveMs: SEARCH_CONTEXT_KEEP_ALIVE_MS,
      })
      if (typeof body.analysisStale !== 'boolean') malformed()
      target.stale ||= body.analysisStale
      if (!collectStats) continue
      const row = verified(() => validateStatsResultPayload(body.stats))
      checkStats(row)
      source.stats = row
      rows.push(row)
      for (const token of [...Object.keys(row.docFrequencies), ...(row.expanded ?? [])]) tokens.add(token)
    }
    collected.set(target, rows)
  }
  for (const sources of all.values())
    for (const source of sources) {
      const row = source.stats
      if (!row) continue
      const missing = [...tokens].filter(token => !Object.hasOwn(row.docFrequencies, token))
      io.charge(tokens.size)
      if (!missing.length) continue
      const { docFrequencies } = await io.send(source, 'stats', { tokens: missing })
      if (!isRecord(docFrequencies)) malformed()
      for (const token of missing) {
        const n = docFrequencies[token]
        if (
          !Object.hasOwn(docFrequencies, token) ||
          typeof n !== 'number' ||
          !Number.isSafeInteger(n) ||
          n < 0 ||
          n > row.totalDocuments
        )
          malformed()
        Object.defineProperty(row.docFrequencies, token, { value: n, enumerable: true })
      }
    }
  const stats = statistics([...all.keys()], collected)
  for (const [target, rows] of collected)
    if (!target.shared && rows.length) {
      const index = { ...target, shared: true }
      const one = statistics([index], new Map([[index, rows]])).get(index)
      if (one) stats.set(target, one)
    }
  return stats
}
function componentMap(value: unknown): value is Record<string, number> {
  return isRecord(value) && Object.values(value).every(n => typeof n === 'number')
}
async function fetchDocuments(
  io: Exchange,
  source: Source,
  docs: Map<string, AnyDocument>,
  ids: string[],
  components: boolean,
  vectors: boolean,
  fields?: string[],
) {
  const scores = new Map<string, ScoreComponents>()
  for (let at = 0; at < ids.length; at += FETCH_GROUP_DOCUMENT_IDS) {
    const batch = ids.slice(at, at + FETCH_GROUP_DOCUMENT_IDS)
    io.charge(batch.length)
    const result = await io.send(source, 'fetch', {
      ids: batch,
      vectors,
      includeScoreComponents: components,
      ...(fields ? { fields } : {}),
    })
    const { documents } = verified(() => validateFetchResultPayload(result))
    const expected = new Set(batch)
    for (const doc of documents) {
      if (!expected.delete(doc.docId)) malformed()
      docs.set(doc.docId, doc.document)
      if ('scoreComponents' in doc) {
        const c = doc.scoreComponents
        if (!isRecord(c) || !componentMap(c.termFrequencies) || !componentMap(c.fieldLengths) || !componentMap(c.idf))
          malformed()
        scores.set(doc.docId, { termFrequencies: c.termFrequencies, fieldLengths: c.fieldLengths, idf: c.idf })
      }
    }
  }
  return scores
}

function remoteReads(io: Exchange, target: Target, sources: Source[], merge: MergeOptions) {
  const keyword = new Set<string>()
  const sortKeys = new Map<string, ComparableSortValue[]>()
  const docs = new Map<string, AnyDocument>()
  const scores = new Map<string, ScoreComponents>()
  const byPartition = new Map(sources.map(s => [s.partitionId, s]))
  const projection = target.query.document
  const vectors =
    !!merge.group?.reduce ||
    target.entry.config.returnVectors === true ||
    (typeof projection === 'object' && (projection.vectors === true || !!projection.include))
  target.reads = cachedReads(docs, sortKeys)
  target.scores = scores
  const partial = new Set<string>()
  target.fetch = async (ids, required, fields) => {
    const batches = new Map<Source, string[]>()
    for (const id of new Set(ids)) {
      if (docs.has(id) && (fields || !partial.has(id))) continue
      const source = byPartition.get(resolvePartitionId(id, sources.length)) ?? malformed()
      const batch = batches.get(source) ?? []
      batch.push(id)
      batches.set(source, batch)
    }
    for (const [source, batch] of batches) {
      for (const id of batch) {
        if (fields) partial.add(id)
        else if (partial.delete(id)) docs.delete(id)
      }
      const components = !fields && !!target.query.includeScoreComponents && batch.some(id => keyword.has(id))
      const retrieved = await fetchDocuments(io, source, docs, batch, components, !fields && vectors, fields)
      for (const id of batch) {
        if (!docs.has(id)) {
          if (required || keyword.has(id))
            throw new NarsilError(ErrorCodes.SEARCH_CONTEXT_MISSING, 'A ranked document is missing')
          continue
        }
        if (components && keyword.has(id)) scores.set(id, retrieved.get(id) ?? malformed())
      }
    }
  }
  const members: Candidate[] = []
  return { keyword, sortKeys, members }
}

async function ranking(
  io: Exchange,
  target: Target,
  sources: Source[],
  cache: ReturnType<typeof remoteReads>,
  stats: GlobalStatistics | undefined,
  semantic: boolean,
  anchor?: Anchor,
  anchorIndex?: string,
): Promise<FanOutResult> {
  const pieces: ScoredDocument[][] = []
  const buckets: Array<Record<string, FacetResult>> = []
  const counts: number[] = []
  let matchedExact = true
  for (const source of sources) {
    const params = { ...source.params, mode: semantic ? 'vector' : 'fulltext', hybrid: null }
    if (semantic) {
      params.term = null
      if (target.keyword) {
        params.facets = null
        params.group = null
      }
    } else params.vector = null
    const result = await io.send(source, 'search', {
      params,
      ...(anchor && anchorIndex
        ? {
            after: {
              docId: anchor.a,
              includeEqual: compareCodePoints(target.index, anchorIndex) > 0,
              ...(anchor.k ? { sortValues: anchor.k } : { score: anchor.s }),
            },
          }
        : {}),
      ...(params.facets
        ? { facetShardSize: oversampledShardSize(params.facetSize ?? DEFAULT_QUERY_CONFIG.defaultFacetSize) }
        : {}),
      ...(stats && !semantic ? { globalStats: stats } : {}),
    })
    const reply = verified(() => validateSearchResultPayload(result))
    const part = reply.results[0]
    if (
      reply.results.length !== 1 ||
      part.partitionId !== source.partitionId ||
      typeof result.countExact !== 'boolean' ||
      'contextId' in result
    )
      malformed()
    io.charge(part.scored.length)
    counts.push(part.totalHits)
    matchedExact &&= result.countExact
    const ids = new Set(part.scored.map(r => r.docId))
    if (ids.size !== part.scored.length) malformed()
    function read({ docId, score, sortValues }: ScoredEntry) {
      if (score === null || resolvePartitionId(docId, sources.length) !== source.partitionId) malformed()
      if (!semantic) cache.keyword.add(docId)
      if (params.sort?.length) {
        if (
          !sortValues ||
          sortValues.length !== params.sort.length ||
          sortValues.some(value => value !== toComparableSortValue(value))
        )
          malformed()
        cache.sortKeys.set(docId, sortValues.map(toComparableSortValue))
      }
      return { docId, score, termFrequencies: {}, fieldLengths: {}, idf: {} }
    }
    pieces.push(part.scored.map(read))
    if (Boolean(params.group) !== Boolean(reply.groups)) malformed()
    const seen = new Set<string>()
    for (const group of reply.groups ?? []) {
      if (
        !params.group ||
        group.scored.length > params.group.maxPerGroup ||
        !group.scored.length ||
        params.group.fields.some(field => !Object.hasOwn(group.values, field))
      )
        malformed()
      io.charge(group.scored.length)
      for (const row of group.scored) {
        const { docId, score } = read(row)
        if (seen.has(docId)) malformed()
        seen.add(docId)
        cache.members.push({
          id: docId,
          score,
          source: target,
          document: {},
          key: cache.sortKeys.get(docId),
          ...(target.query.includeScoreComponents && !semantic
            ? { scoreComponents: { termFrequencies: {}, fieldLengths: {}, idf: {} } }
            : {}),
        })
      }
    }
    if (reply.facets)
      buckets.push(
        Object.fromEntries(
          Object.entries(reply.facets).map(([field, values]) => [
            field,
            {
              values: Object.fromEntries(values.map(v => [v.value, add(0, v.count)])),
              count: values.length,
              errorBound: add(0, reply.facetErrorBounds?.[field] ?? 0),
            },
          ]),
        ),
      )
  }
  const facets = buckets.length && target.query.facets ? mergeFacets(buckets, target.query.facets) : undefined
  return {
    scored: target.query.sort ? pieces.flat() : kWayMerge(pieces),
    totalMatched: sumCounts(counts),
    matchedExact,
    facets,
  }
}

export function remoteRankings(io: Exchange, all: Map<Target, Source[]>): typeof rankings {
  return async (targets, merge, limit, _work, anchor) => {
    const caches = new Map<Target, ReturnType<typeof remoteReads>>()
    for (const [target, sources] of all) {
      caches.set(target, remoteReads(io, target, sources, merge))
      for (const source of sources) {
        source.params.limit = Math.min(limit, MAX_LIMIT)
        if (source.params.vector && merge.hybrid?.depth !== undefined)
          source.params.vector.rescoreWindow = HYBRID_RESCORE_WINDOW
      }
    }
    const stats = await collect(io, all)
    const answer = await combineRankings(targets, merge, async (target, semantic) => {
      const sources = all.get(target)
      const cache = caches.get(target)
      if (!sources || !cache) malformed()
      const result = await ranking(
        io,
        target,
        sources,
        cache,
        stats.get(target),
        semantic,
        anchor,
        anchor && targets[anchor.i].index,
      )
      if (merge.ranking === 'rank' && cache.members.length && (!semantic || !target.keyword))
        await weightMembers(io, sources, target, merge, cache.members, result.scored, semantic)
      return result
    })
    if (merge.group) {
      const rows = [...caches.values()].flatMap(cache => cache.members)
      answer.groupRows = combineLists(
        rows.map(row => [row]),
        merge,
        answer.order,
        rows.length,
      )
    }
    return answer
  }
}
