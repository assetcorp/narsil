import {
  clampLimit,
  clampOffset,
  createPatternWorkMeter,
  loadRerankRuntime,
  now,
  requireWithinResultWindow,
  runEngineQuery,
  sortSignatureOf,
} from '#platform/multi-search-host'
import type { EngineCore } from '../engine/core'
import { RESULT_WINDOW } from '../search/constants'
import type { NarsilConfig } from '../types/config'
import type { MergedResult, MergedSearch } from '../types/multi-search'
import { badCursor, pageOf } from './cursor'
import { mergeFacets } from './facets'
import { admit, independent, requireBudget } from './independent'
import { selectPage } from './page'
import { distinctHits, fuse, identity, rankings, restrictPins } from './rank'
import { incompatible, type Request, readRequest } from './request'
import { groupHits, place, project, reranker } from './results'
import { checkResponse } from './size'
import { sumCounts } from './statistics'
import { type Target, withTargets } from './targets'

export async function mergeSearch(
  core: EngineCore,
  request: MergedSearch,
  targets: Target[],
  signal: AbortSignal,
  start: number,
  search: typeof rankings = rankings,
): Promise<MergedResult> {
  const merge = request.merge ?? {}
  const limit = clampLimit(merge.limit)
  const offset = clampOffset(merge.offset)
  requireWithinResultWindow(limit, offset)
  const vectors = targets.some(t => t.usesVector)
  const hybrid = vectors && targets.some(t => t.keyword)
  if (merge.hybrid && !hybrid) incompatible('Fusion needs keyword and vector rankings')
  if (merge.sort && (merge.ranking || hybrid || merge.rerank))
    incompatible('A sort cannot be combined with ranking, fusion, or reranking')
  sortSignatureOf(merge.sort)
  const page = await pageOf(targets, merge)
  const positional = vectors || merge.ranking === 'rank' || merge.rerank !== undefined
  if (positional) requireWithinResultWindow(limit, page.d + offset)
  const depth = merge.hybrid?.depth
  if (depth !== undefined) {
    const code = await loadRerankRuntime()
    code.fixedHybridDepthOf(merge.hybrid)
    code.requireWithinHybridDepth(page.d, offset, depth)
  }
  const canPage = !hybrid || depth !== undefined || merge.rerank !== undefined
  if (!canPage && merge.searchAfter !== undefined) badCursor()
  const rerank = await reranker(core, targets, merge, signal)
  const reach = (positional || merge.pinned?.length ? page.d : 0) + offset + limit
  const fusionDepth =
    depth ?? (rerank ? Math.max(rerank.window + 1, Math.min(reach + 1, RESULT_WINDOW)) : offset + limit)
  const needed = hybrid
    ? Math.max(fusionDepth, depth ?? reach)
    : Math.max(Math.min(reach + 1, RESULT_WINDOW), rerank ? rerank.window + 1 : 0) + (merge.pinned?.length ?? 0)
  requireBudget(needed * targets.reduce((n, t) => n + Number(t.keyword) + Number(t.usesVector), 0))
  const work = createPatternWorkMeter(core.patternWorkCap, undefined, signal)
  const seek = !positional && !merge.pinned?.length && !merge.group ? page.anchor : undefined
  const answer = await search(targets, merge, needed, work, seek)
  if (merge.pinned?.length && core.pluginRegistry.hasHooks('beforeSearch'))
    restrictPins(targets, merge, work, [...answer.text, ...answer.vector])
  for (const target of targets) target.state.releaseRetrieval()
  signal.throwIfAborted()
  let count = answer.count
  let countExact = answer.exact
  const first = answer.text.length || hybrid ? answer.text : answer.vector
  async function fetch(rows: typeof first, groupOnly = false) {
    for (const target of targets)
      if (target.fetch)
        await target.fetch(
          rows.filter(hit => hit.source === target).map(hit => hit.id),
          true,
          groupOnly ? merge.group?.fields.map(target.local) : undefined,
        )
  }
  if (merge.group) await fetch(first, !merge.group.reduce)
  const groups = merge.group ? await groupHits(first, targets, merge, merge.group) : undefined
  const facets = merge.facets ? mergeFacets(answer.facets, merge.facets) : undefined
  let ranked = first
  if (hybrid) {
    const counted = depth ?? reach
    const text = answer.text.slice(0, fusionDepth)
    const vector = answer.vector.slice(0, fusionDepth)
    ranked = fuse(text, vector, merge)
    const textCount = Math.min(counted, text.length)
    const vectorCount = Math.min(counted, vector.length)
    count =
      textCount === text.length && vectorCount === vector.length
        ? ranked.length
        : distinctHits([...text.slice(0, textCount), ...vector.slice(0, vectorCount)])
    countExact &&= textCount + vectorCount === answer.count
    if (depth !== undefined) ranked = ranked.slice(0, depth)
  }
  if (rerank) {
    await fetch(ranked.slice(0, rerank.window))
    ranked = await rerank.reorder(ranked)
  }
  if (merge.pinned)
    for (const t of targets)
      if (t.fetch)
        await t.fetch(
          merge.pinned.filter(p => p.index === t.index && t.permittedPins?.has(p.docId) !== false).map(p => p.docId),
          false,
        )
  const pinned = await place(ranked, targets, merge)
  if (pinned.extra) {
    if (hybrid && countExact) {
      const pins = pinned.hits.filter(hit => pinned.placed.has(identity(hit)))
      count = distinctHits([...answer.text, ...answer.vector, ...pins])
    } else if (!hybrid && ranked.length === count) count = sumCounts([count, pinned.extra])
    else countExact = false
  }
  const ordered = depth === undefined ? pinned.hits : pinned.hits.slice(0, depth)
  const { selected, cursor } = selectPage(
    ordered,
    pinned.placed,
    targets,
    page,
    answer.order,
    positional,
    canPage,
    offset,
    limit,
  )
  await fetch(selected)
  signal.throwIfAborted()
  const hits = project(selected, targets, merge)
  const totalPartitions = sumCounts(targets.map(t => t.partitionCount ?? t.manager.partitionCount))
  const result = {
    hits,
    count,
    countExact,
    elapsed: now() - start,
    cursor,
    groups,
    facets,
    analysisStale: targets.some(t => t.stale) ? true : undefined,
    coverage: { totalPartitions, queriedPartitions: totalPartitions, timedOutPartitions: 0, failedPartitions: 0 },
  }
  result satisfies Record<keyof MergedResult, unknown>
  if (result.analysisStale === undefined) Reflect.deleteProperty(result, 'analysisStale')
  checkResponse(result)
  return result
}

export async function multiQuery(
  core: EngineCore,
  input: Request,
  spaces?: NarsilConfig['vectorSpaces'],
  outer?: AbortSignal,
) {
  core.guardShutdown()
  const start = now()
  const signal = outer ? AbortSignal.any([core.abortController.signal, outer]) : core.abortController.signal
  const request = readRequest(input)
  return admit(core, async () => {
    if (request.mode !== 'merged')
      return independent(request, (name, query) => runEngineQuery(core, name, query, { signal }), signal)
    const result = await withTargets(core, request, spaces, signal, targets =>
      mergeSearch(core, request, targets, signal, start),
    )
    await observeSearch(core, request, result)
    return result
  })
}
export async function observeSearch(core: EngineCore, request: MergedSearch, result: MergedResult) {
  if (!core.pluginRegistry.hasHooks('afterSearch')) return
  for (const { index, query } of request.searches) {
    try {
      const hits = result.hits.filter(hit => hit.index === index)
      const groups = result.groups
        ?.map(group => ({ ...group, hits: group.hits.filter(hit => hit.index === index) }))
        .filter(group => group.hits.length)
      await core.pluginRegistry.runHook('afterSearch', {
        indexName: index,
        params: query,
        results: structuredClone({ ...result, hits, groups }),
      })
    } catch (error) {
      console.warn('afterSearch plugin hook error:', error)
    }
  }
}
export { bindMultiSearchHost } from '#platform/multi-search-host'
