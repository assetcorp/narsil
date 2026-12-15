import { compareCodePoints } from '../../../core/ordering'
import {
  DEFAULT_SUGGEST_LIMIT,
  MAX_SUGGEST_LIMIT,
  MAX_SUGGEST_SCATTER_LIMIT,
  SUGGEST_OVERSAMPLE_FACTOR,
  SUGGEST_OVERSAMPLE_PADDING,
} from '../../../engine/constants'
import type { QueryEmbeddings } from '../../../engine/resolve-vector-text'
import { engineCoreOf } from '../../../narsil/internals'
import { runEnginePreflight } from '../../../narsil/reads'
import { clampRowCount } from '../../../search/pagination'
import type { PreflightResult, SuggestResult } from '../../../types/results'
import type { QueryParams, SuggestParams } from '../../../types/search'
import { allocationForBm25Query } from '../../query/bm25-routing'
import {
  createPreflightMessage,
  createSuggestMessage,
  validatePreflightResultPayload,
  validateSuggestResultPayload,
} from '../../query/codec'
import { rethrowAsRefusal, rethrowQueryRefusal } from '../../query/failover'
import { allocationForPhraseQuery, queryReadsPhrases } from '../../query/phrase-routing'
import { rerunOnNewerGeneration } from '../analysis-change/rerun'
import type { OutsideIndex } from '../operation-tracker'
import { countIsExactFor } from '../query-conversion'
import { currentQueryAllocation, queryAllocation, requireQueryCopy } from '../request-identity'
import { routableAllocation } from '../routable-allocation'
import { bm25RoutingFor } from './bm25'
import { embedClusterQuery, querySignal } from './embedding'
import { type ClusterReadDeps, gatherFromEveryPartition, sendReadRequest } from './scatter'

/**
 * Works out how many completions one node must return so that merging the
 * nodes' answers ranks the same terms the whole index would.
 *
 * A term ranking low on every node can still lead the cluster, so each node
 * reports more completions than the caller asked for, and the coordinator
 * merges from that wider pool.
 *
 * @param clientLimit - The number of completions the caller asked for.
 * @returns The number of completions to ask each node for.
 */
export function suggestNodeLimit(clientLimit: number): number {
  const oversampled = Math.ceil(clientLimit * SUGGEST_OVERSAMPLE_FACTOR) + SUGGEST_OVERSAMPLE_PADDING
  return Math.min(oversampled, MAX_SUGGEST_SCATTER_LIMIT)
}

export async function suggestCluster(
  deps: ClusterReadDeps,
  indexName: string,
  params: SuggestParams,
): Promise<SuggestResult> {
  const allocation = await routableAllocation(deps.config.coordinator, indexName)
  if (allocation === null) {
    return deps.engine.suggest(indexName, params)
  }

  const startTime = performance.now()
  const clientLimit = Math.max(1, Math.min(clampRowCount(params.limit, DEFAULT_SUGGEST_LIMIT), MAX_SUGGEST_LIMIT))
  const prefix = params.prefix.trim()
  if (prefix.length === 0) {
    return { terms: [], elapsed: performance.now() - startTime }
  }

  const nodeLimit = suggestNodeLimit(clientLimit)
  const gathered = await rerunOnNewerGeneration(deps.analysisView, indexName, async () => {
    const analysisGeneration = await deps.analysisView.generationFor(indexName)
    return gatherFromEveryPartition(
      allocation,
      indexName,
      async group => {
        if (group.nodeId === deps.nodeId) {
          const local = await deps.analysisView
            .answerAt(indexName, analysisGeneration, () =>
              deps.engine.suggestPartitions(indexName, { prefix, limit: nodeLimit }, group.partitionIds),
            )
            .catch(rethrowAsRefusal)
          return { terms: local.terms, analysisStale: local.analysisStale === true }
        }
        const message = createSuggestMessage(
          { indexName, partitionIds: group.partitionIds, prefix, limit: nodeLimit, analysisGeneration },
          deps.nodeId,
        )
        return sendReadRequest(deps, group.nodeId, message, indexName, validateSuggestResultPayload)
      },
      deps.readLiveAllocation,
    )
  })

  const mergedFrequencies = new Map<string, number>()
  let analysisStale = false
  for (const result of gathered) {
    analysisStale = analysisStale || result.analysisStale
    for (const entry of result.terms) {
      mergedFrequencies.set(entry.term, (mergedFrequencies.get(entry.term) ?? 0) + entry.documentFrequency)
    }
  }

  const terms = Array.from(mergedFrequencies.entries())
    .map(([term, documentFrequency]) => ({ term, documentFrequency }))
    .sort((a, b) => b.documentFrequency - a.documentFrequency || compareCodePoints(a.term, b.term))

  if (terms.length > clientLimit) {
    terms.length = clientLimit
  }

  const result: SuggestResult = { terms, elapsed: performance.now() - startTime }
  if (analysisStale) {
    result.analysisStale = true
  }
  return result
}

export async function preflightCluster(
  deps: ClusterReadDeps,
  indexName: string,
  params: QueryParams,
  settingName: string,
  outside: OutsideIndex,
  cache?: QueryEmbeddings,
): Promise<PreflightResult> {
  const coordinator = deps.config.coordinator
  const route = await queryAllocation(coordinator, indexName)
  if (route === null) {
    const core = engineCoreOf(deps.engine)
    if (core && params.vector?.text !== undefined)
      return outside(() => runEnginePreflight(core, indexName, params, { signal: querySignal(deps, params) }))
    return deps.engine.preflight(indexName, params)
  }

  const startTime = performance.now()
  const { indexUuid } = route
  let resolved = params
  if (params.vector?.text !== undefined) {
    const settings = await deps.vectorReads.settingsOf(indexName, route)
    resolved = await outside(() => embedClusterQuery(deps, settings, params, cache, querySignal(deps, params)))
  }
  const gathered = await rerunOnNewerGeneration(deps.analysisView, indexName, async () => {
    const allocation = resolved === params ? route : await currentQueryAllocation(coordinator, indexName, indexUuid)
    const { wireParams, indexBm25, carriesBm25 } = await bm25RoutingFor(deps, settingName, resolved)
    wireParams.analysisGeneration = await deps.analysisView.generationFor(indexName)
    const bm25Allocation = carriesBm25
      ? await allocationForBm25Query(indexName, allocation, () => coordinator.listNodes())
      : allocation
    const routedAllocation = queryReadsPhrases(params.term)
      ? await allocationForPhraseQuery(indexName, bm25Allocation, () => coordinator.listNodes())
      : bm25Allocation
    return gatherFromEveryPartition(routedAllocation, indexName, async group => {
      if (group.nodeId === deps.nodeId) {
        const held = await requireQueryCopy({ engine: deps.engine, coordinator }, indexName, indexUuid)
        const local = await deps.analysisView
          .answerAt(indexName, wireParams.analysisGeneration ?? 0, () =>
            deps.engine.preflightPartitions(indexName, resolved, group.partitionIds, indexBm25, held),
          )
          .catch(rethrowQueryRefusal)
        return { count: local.count, analysisStale: local.analysisStale === true }
      }
      const message = createPreflightMessage(
        { indexName, indexUuid, partitionIds: group.partitionIds, params: wireParams },
        deps.nodeId,
      )
      return sendReadRequest(deps, group.nodeId, message, indexName, validatePreflightResultPayload).catch(
        rethrowQueryRefusal,
      )
    })
  })

  let count = 0
  let analysisStale = false
  for (const result of gathered) {
    count += result.count
    analysisStale = analysisStale || result.analysisStale
  }

  const result: PreflightResult = {
    count,
    countExact: countIsExactFor(params),
    elapsed: performance.now() - startTime,
  }
  if (analysisStale) {
    result.analysisStale = true
  }
  return result
}
