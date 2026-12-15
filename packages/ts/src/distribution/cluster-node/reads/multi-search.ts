import { createPatternWorkMeter } from '../../../core/pattern-index/work-meter'
import type { EngineCore } from '../../../engine/core'
import type { QueryEmbeddings } from '../../../engine/resolve-vector-text'
import { now } from '../../../engine/validation'
import { ErrorCodes, isNarsilError, NarsilError } from '../../../errors'
import { mergeSearch, multiQuery, observeSearch } from '../../../multi-search'
import { admit, independent } from '../../../multi-search/independent'
import { type Request, readRequest } from '../../../multi-search/request'
import { type Target, withTargets } from '../../../multi-search/targets'
import { engineCoreOf, queryReadOptionsOf } from '../../../narsil/internals'
import { queryBindingOf } from '../../../search/cursor-binding'
import type { MergedSearch } from '../../../types/multi-search'
import type { QueryResult } from '../../../types/results'
import type { QueryParams } from '../../../types/search'
import { readIndexMetadataSnapshot } from '../../cluster/index-metadata'
import { MULTI_SEARCH_SPEC_VERSION, reachesVersion, sharesMajorVersion } from '../../cluster/version'
import { collectActiveCandidates, queryKeyedSelector } from '../../query/selection'
import type { ClusterNodeOperationDeps } from '../node-operations'
import { currentQueryAllocation } from '../request-identity'
import { routableAllocation } from '../routable-allocation'
import { bm25RoutingFor } from './bm25'
import { querySignal } from './embedding'
import { type Exchange, exchange, type Source } from './multi-exchange'
import { remoteRankings } from './multi-rank'

function notReady(): never {
  throw new NarsilError(ErrorCodes.MULTI_SEARCH_NOT_READY, 'A complete set of eligible search contexts is unavailable')
}
interface Placement {
  serving: string
  generation: number
  name: string
  identity: string
  core: EngineCore
  partitionCount: number
  copies: Map<number, string>
}
async function answer(
  deps: ClusterNodeOperationDeps,
  request: MergedSearch,
  core: EngineCore,
  signal: AbortSignal,
  io: Exchange,
  start: number,
  retry: boolean,
  embeddings: QueryEmbeddings,
  identities: Map<string, string>,
) {
  const { coordinator, readDeps } = deps
  const nodes = await coordinator.listNodes()
  const supported = new Set(
    nodes
      .filter(n => sharesMajorVersion(n.version) && reachesVersion(n.version, MULTI_SEARCH_SPEC_VERSION))
      .map(n => n.nodeId),
  )
  const placement = new Map<string, Placement>()
  const opened: Source[] = []
  const releases: Array<() => void> = []
  const options = readDeps.config.engine
  try {
    for (const { index, query } of request.searches) {
      signal.throwIfAborted()
      const name = await deps.servingName(index)
      const allocation = await routableAllocation(coordinator, name)
      if (!allocation) {
        if (identities.has(index)) notReady()
        if (!core.indexRegistry.has(name)) core.requireIndex(name)
        continue
      }
      const snapshot = await readIndexMetadataSnapshot(coordinator, name)
      if (!snapshot) notReady()
      const { record } = snapshot
      const first = identities.get(index)
      if (first !== undefined && first !== record.indexUuid) {
        throw new NarsilError(ErrorCodes.INDEX_NOT_FOUND, `Index "${index}" changed during multi-search`)
      }
      identities.set(index, record.indexUuid)
      if (
        allocation.assignments.size !== record.partitionCount ||
        (allocation.indexUuid !== undefined && allocation.indexUuid !== record.indexUuid)
      )
        notReady()
      const copies = new Map<number, string>()
      const choose = queryKeyedSelector(queryBindingOf(query))
      for (const [partitionId, assignment] of allocation.assignments) {
        const eligible = collectActiveCandidates(assignment)
        if (!eligible.length)
          throw new NarsilError(ErrorCodes.QUERY_NO_ACTIVE_REPLICA, 'A partition has no eligible copy')
        const peers = eligible.filter(n => supported.has(n))
        if (!peers.length) notReady()
        const chosen = choose(peers, partitionId)
        copies.set(
          partitionId,
          retry && peers.length > 1
            ? choose(
                peers.filter(p => p !== chosen),
                partitionId,
              )
            : chosen,
        )
      }
      const remote =
        deps.engine.indexUuidOf(name) === record.indexUuid
          ? undefined
          : await readDeps.placements.acquire(name, snapshot, core)
      if (remote) releases.push(remote.release)
      placement.set(index, {
        name: remote?.name ?? name,
        serving: name,
        generation: snapshot.settings?.analysisGeneration ?? 0,
        identity: record.indexUuid,
        core: remote?.core ?? core,
        partitionCount: record.partitionCount,
        copies,
      })
    }
    if (!placement.size) return multiQuery(core, request, options?.vectorSpaces, signal)
    if (placement.size !== request.searches.length) notReady()
    const result = await withTargets(
      core,
      request,
      options?.vectorSpaces,
      signal,
      async targets => {
        const all = new Map<Target, Source[]>()
        const keywords = targets.some(t => t.keyword)
        for (const target of targets) {
          const route = placement.get(target.index) ?? notReady()
          if (target.entry.indexUuid !== route.identity) notReady()
          if (embeddings.size) await currentQueryAllocation(readDeps.config.coordinator, route.serving, route.identity)
          const { wireParams, indexBm25 } = await bm25RoutingFor(readDeps, route.serving, {
            ...target.query,
            group:
              request.merge?.group && (target.keyword || !keywords)
                ? { ...request.merge.group, fields: request.merge.group.fields.map(target.local) }
                : undefined,
            facets:
              request.merge?.facets && (target.keyword || !keywords)
                ? Object.fromEntries(
                    Object.entries(request.merge.facets).map(([field, config]) => [target.local(field), config]),
                  )
                : undefined,
          })
          target.indexBm25 = indexBm25
          wireParams.analysisGeneration = route.generation
          wireParams.scoring = target.shared
            ? 'dfs'
            : (target.query.scoring ?? target.entry.config.defaultScoring ?? 'local')
          const selected: Source[] = []
          for (const [partitionId, node] of route.copies) {
            const source = {
              indexName: route.serving,
              indexUuid: route.identity,
              partitionId,
              node,
              params: wireParams,
            }
            selected.push(source)
            opened.push(source)
          }
          all.set(target, selected)
        }
        return mergeSearch(core, request, targets, signal, start, remoteRankings(io, all))
      },
      placement,
      embeddings,
    )
    if (request.merge?.rerank)
      for (const route of placement.values())
        await currentQueryAllocation(readDeps.config.coordinator, route.serving, route.identity)
    await observeSearch(core, request, result)
    return result
  } finally {
    await Promise.allSettled(opened.filter(s => s.contextId).map(s => io.send(s, 'close', {})))
    for (const release of releases) release()
  }
}
export async function clusterMultiQuery(
  deps: ClusterNodeOperationDeps,
  input: Request,
  query: (index: string, params: QueryParams, cache: QueryEmbeddings, signal: AbortSignal) => Promise<QueryResult>,
) {
  const start = now()
  const request = readRequest(input)
  const core = engineCoreOf(deps.engine) ?? notReady()
  const options = queryReadOptionsOf(input.searches[0].query)
  const signal = querySignal(deps.readDeps, input.searches[0].query)
  const embeddings: QueryEmbeddings = new Map()
  if (request.mode !== 'merged')
    return admit(deps, () => independent(request, (index, params) => query(index, params, embeddings, signal), signal))
  return deps.trackOp(null, () =>
    admit(deps, async () => {
      const identities = new Map<string, string>()
      const io = exchange(deps.readDeps, createPatternWorkMeter(core.patternWorkCap, undefined, signal), signal)
      try {
        return await answer(deps, request, core, signal, io, start, false, embeddings, identities)
      } catch (error) {
        signal.throwIfAborted()
        if (
          !isNarsilError(error) ||
          ![
            ErrorCodes.SEARCH_CONTEXT_MISSING,
            ErrorCodes.ANALYSIS_GENERATION_MISSING,
            ErrorCodes.SEARCH_STATE_MOVED,
            ErrorCodes.QUERY_NO_ACTIVE_REPLICA,
            ErrorCodes.QUERY_ROUTING_FAILED,
          ].some(code => code === error.code)
        )
          throw error
        await options?.reauthorise?.()
        signal.throwIfAborted()
        if (error.code === ErrorCodes.ANALYSIS_GENERATION_MISSING)
          for (const { index } of request.searches)
            await deps.readDeps.analysisView.refresh(await deps.servingName(index))
        return answer(deps, request, core, signal, io, start, true, embeddings, identities)
      }
    }),
  )
}
