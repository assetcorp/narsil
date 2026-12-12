import { isDeepStrictEqual } from 'node:util'
import { indexFolds, loadFoldingForQuery } from '../../../core/folding/code'
import { compareCodePoints } from '../../../core/ordering'
import { compareScores } from '../../../core/ordering/scores'
import { createPatternWorkMeter } from '../../../core/pattern-index/work-meter'
import { resolveProjection } from '../../../core/projection'
import { loadQueryCode } from '../../../engine/query'
import { validQueryParams } from '../../../engine/query/shared'
import { requirePinnedState } from '../../../engine/query/state'
import { ErrorCodes, NarsilError } from '../../../errors'
import { requireBudget } from '../../../multi-search/independent'
import { retrieve } from '../../../multi-search/rank'
import { invalid } from '../../../multi-search/request'
import { engineCoreOf } from '../../../narsil/internals'
import { collectQueryTermStats } from '../../../partitioning/distributed-scoring'
import type { StatePin } from '../../../partitioning/manager/state-pins'
import { normalizeSort, sortModesOf } from '../../../search/sorting'
import { encodeDocumentReply } from '../../../serialization/document-encoding'
import type { ScoreComponents } from '../../../types/results'
import { validateGlobalStatistics } from '../../query/codec'
import { collectActiveCandidates } from '../../query/selection'
import { validateWireParams } from '../../query/validators/search'
import { decodeRequestPayload } from '../../request-decode'
import type { RespondFn, TransportMessage, WireQueryParams } from '../../transport/types'
import { FETCH_GROUP_DOCUMENT_IDS, MAX_MULTI_CONTEXTS, SEARCH_CONTEXT_ENTRY_HEAP_BYTES } from '../constants'
import { answerRefusalOf, refuseEncodeWithoutRoom } from '../memory/answer-room'
import { wireParamsToLocal } from '../query-conversion'
import { keepAliveOf, type SearchContextRegistry } from '../search-contexts'
import { mergedPage } from './merged-page'
import { convertLocalFacetBoundsToWire, convertLocalFacetsToWire } from './queries'
import type { DataNodeHandlerDeps } from './types'

interface Held {
  owner: string
  index: string
  uuid: string
  partition: number
  pin: StatePin
  params: WireQueryParams
  commonFields: Map<string, string>
  components: Map<string, ScoreComponents>
  rankings: Map<string, Array<{ docId: string; score: number }>>
}
const states = new WeakMap<SearchContextRegistry, Map<string, Held>>()
function missing(): never {
  throw new NarsilError(ErrorCodes.SEARCH_CONTEXT_MISSING, 'The merged search context is unavailable')
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function queryOf(value: unknown) {
  validateWireParams(value)
  const params = value as WireQueryParams
  if (params.pinned != null || params.searchAfter != null || params.offset !== 0 || params.vector?.text != null)
    invalid('Invalid merged partition request')
  return params
}
function scope(params: WireQueryParams, vector: boolean) {
  const {
    limit: _,
    mode: _m,
    facets: _f,
    facetSize: _s,
    group: _g,
    term,
    vector: clause,
    hybrid: _h,
    ...common
  } = params
  return { ...common, term: vector ? null : term, vector: vector ? clause : null }
}
function counts(value: unknown) {
  const stats = validateGlobalStatistics(value)
  for (const n of [
    stats.totalDocuments,
    ...Object.values(stats.docFrequencies),
    ...Object.values(stats.totalFieldLengths),
  ])
    if (!Number.isSafeInteger(n) || n < 0) invalid('Invalid merged statistics')
  for (const n of Object.values(stats.docFrequencies)) if (n > stats.totalDocuments) invalid('Invalid token count')
  return stats
}
export async function handleMultiSearch(message: TransportMessage, respond: RespondFn, deps: DataNodeHandlerDeps) {
  const input = decodeRequestPayload(message.payload, message.type)
  if (!record(input)) invalid('Invalid query.multi request')
  const { indexName, indexUuid, operation, partitionId, workLimit, body } = input
  if (
    typeof indexName !== 'string' ||
    typeof indexUuid !== 'string' ||
    !indexUuid ||
    typeof partitionId !== 'number' ||
    !Number.isInteger(partitionId) ||
    partitionId < 0 ||
    partitionId > 0xffffffff ||
    typeof workLimit !== 'number' ||
    !Number.isSafeInteger(workLimit) ||
    workLimit < 0 ||
    !record(body)
  )
    invalid('Invalid merged search request')
  const registry = deps.searchContexts
  const core = engineCoreOf(deps.engine)
  if (!registry || !core) missing()
  const held = states.get(registry) ?? new Map<string, Held>()
  states.set(registry, held)
  const owner = message.sourceId
  let id = input.contextId
  const current = typeof id === 'string' ? held.get(id) : undefined
  if (operation === 'open') {
    if (id !== undefined) invalid('An open request cannot specify a context')
  } else {
    if (typeof id !== 'string' || !id) missing()
    if (
      current &&
      (current.owner !== owner ||
        current.index !== indexName ||
        current.uuid !== indexUuid ||
        current.partition !== partitionId)
    )
      missing()
    if (operation !== 'close' && (!current || !registry.read(id, []))) missing()
  }
  const meter = createPatternWorkMeter(Math.min(core.patternWorkCap, workLimit))
  async function send(result: object) {
    await respond({
      type: 'query.multi_result',
      requestId: message.requestId,
      sourceId: deps.nodeId,
      payload: encodeDocumentReply({
        operation,
        indexName,
        indexUuid,
        partitionId,
        contextId: id,
        workUsed: meter.cap - meter.remaining(),
        body: result,
      }),
    })
  }
  if (operation === 'close') {
    if (workLimit || Object.keys(body).length) invalid('Invalid close request')
    if (current && typeof id === 'string') registry.release(id)
    return send({})
  }
  const assignment = (await deps.coordinator.getAllocation(indexName))?.assignments.get(partitionId)
  if (
    !assignment ||
    !collectActiveCandidates(assignment).includes(deps.nodeId) ||
    deps.engine.indexUuidOf(indexName) !== indexUuid
  )
    throw new NarsilError(ErrorCodes.QUERY_NO_ACTIVE_REPLICA, 'This copy cannot serve the merged search')
  const manager = core.requireManager(indexName)
  const params = current?.params ?? queryOf(body.params)
  const local = wireParamsToLocal(params)
  const term = local.term ?? ''
  const analysis = {
    ...manager.analysis,
    synonyms: manager.synonyms,
    folds: indexFolds(manager.config.foldMarks, manager.language),
  }
  const generation = params.analysisGeneration ?? 0
  try {
    const result = await deps.analysisView.answerAt(indexName, generation, async () => {
      if (operation === 'open') {
        const ms = body.keepAliveMs
        if (
          typeof ms !== 'number' ||
          !Number.isInteger(ms) ||
          ms < 1 ||
          ms > 0xffffffff ||
          typeof body.collectStats !== 'boolean' ||
          !record(body.fieldMap)
        )
          invalid('Invalid context options')
        const commonFields = new Map<string, string>()
        for (const [field, path] of Object.entries(body.fieldMap)) {
          if (typeof path !== 'string' || !path || !field || commonFields.has(path)) invalid('Invalid common field')
          commonFields.set(path, field)
        }
        await loadQueryCode(local)
        await loadFoldingForQuery(term, local.exact, manager.config.foldMarks, manager.language)
        validQueryParams(local, manager.config)
        return manager.publication.read(() => {
          if (core.requireManager(indexName) !== manager || deps.engine.indexUuidOf(indexName) !== indexUuid) missing()
          if (held.size >= MAX_MULTI_CONTEXTS)
            throw new NarsilError(ErrorCodes.TOO_MANY_REQUESTS, 'The search context limit has been reached')
          const refusal = answerRefusalOf(SEARCH_CONTEXT_ENTRY_HEAP_BYTES)
          if (refusal) throw refusal
          const stats = body.collectStats
            ? collectQueryTermStats(manager, term, manager.language, analysis, [partitionId], {
                expansion: { options: local, schema: manager.schema },
              })
            : undefined
          if (stats) for (const token of stats.expanded) stats.docFrequencies[token] ??= 0
          const pin = manager.pinState()
          let key: string
          try {
            key = registry.open(owner, keepAliveOf(ms), new Map(), () => {
              held.delete(key)
              pin.release()
            })
          } catch (error) {
            pin.release()
            throw error
          }
          id = key
          held.set(key, {
            owner,
            index: indexName,
            uuid: indexUuid,
            partition: partitionId,
            params,
            commonFields,
            pin,
            components: new Map(),
            rankings: new Map(),
          })
          return { analysisStale: core.analysisRebuild.isStale(indexName), ...(stats ? { stats } : {}) }
        })
      }
      if (!current || typeof id !== 'string' || !registry.read(id, [])) missing()
      const { pin } = current
      if (operation === 'fetch') {
        if (
          !Array.isArray(body.ids) ||
          body.ids.length > FETCH_GROUP_DOCUMENT_IDS ||
          typeof body.vectors !== 'boolean' ||
          typeof body.includeScoreComponents !== 'boolean'
        )
          invalid('Invalid document fetch')
        const fields = body.fields
        if (fields !== undefined && (!Array.isArray(fields) || fields.some(f => typeof f !== 'string')))
          invalid('Invalid fetch fields')
        const projection = resolveProjection({ include: fields, vectors: body.vectors }, manager.config)
        const documents = []
        for (const docId of body.ids) {
          if (typeof docId !== 'string') invalid('Invalid document ID')
          if (pin.partitionIdOf(docId) !== partitionId) continue
          const document = pin.get(docId, projection)
          const components = current.components.get(docId)
          if (document)
            documents.push({
              docId,
              document,
              highlights: null,
              ...(body.includeScoreComponents && components ? { scoreComponents: components } : {}),
            })
        }
        refuseEncodeWithoutRoom(documents.map(d => d.document))
        return { documents }
      }
      if (operation === 'ranks') {
        const rows = typeof body.mode === 'string' ? current.rankings.get(body.mode) : undefined
        if (!rows || !Array.isArray(body.entries)) invalid('A rank request needs an existing ranking')
        requireBudget(body.entries.length)
        return {
          preceding: body.entries.map(entry => {
            if (!record(entry) || typeof entry.docId !== 'string' || typeof entry.score !== 'number')
              invalid('Invalid rank entry')
            let lo = 0,
              hi = rows.length
            while (lo < hi) {
              const mid = (lo + hi) >>> 1
              const row = rows[mid]
              if ((compareScores(row.score, entry.score) || compareCodePoints(row.docId, entry.docId)) < 0) lo = mid + 1
              else hi = mid
            }
            return lo
          }),
        }
      }
      requirePinnedState(pin)
      if (operation === 'stats') {
        const tokens = body.tokens
        if (!Array.isArray(tokens) || tokens.some(t => typeof t !== 'string')) invalid('Invalid statistics request')
        requireBudget(tokens.length)
        const stats = await manager.publication.read(() => {
          requirePinnedState(pin)
          return collectQueryTermStats(manager, term, manager.language, analysis, [partitionId], { tokens })
        })
        return { docFrequencies: Object.fromEntries(tokens.map(t => [t, stats.docFrequencies[t] ?? 0])) }
      }
      if (operation !== 'search') invalid('Unknown merged search operation')
      const leg = queryOf(body.params)
      const vector = leg.mode === 'vector'
      if (
        leg.hybrid !== null ||
        leg.limit !== params.limit ||
        !isDeepStrictEqual(
          leg.group,
          vector && (params.mode === 'hybrid' || params.term?.trim()) ? null : params.group,
        ) ||
        !isDeepStrictEqual(
          leg.facets,
          vector && (params.mode === 'hybrid' || params.term?.trim()) ? null : params.facets,
        ) ||
        leg.facetSize !== params.facetSize ||
        !isDeepStrictEqual(scope(leg, vector), scope(params, vector)) ||
        (vector ? leg.term !== null || !leg.vector : leg.vector !== null || leg.mode !== 'fulltext')
      )
        invalid('The search differs from its open request')
      const shardSize = body.facetShardSize
      if (
        shardSize !== undefined &&
        (typeof shardSize !== 'number' ||
          !Number.isInteger(shardSize) ||
          shardSize < 1 ||
          shardSize > 0xffffffff ||
          !leg.facets)
      )
        invalid('Invalid facet shard size')
      const query = validQueryParams(
        { ...wireParamsToLocal(leg, shardSize), includeScoreComponents: !vector },
        manager.config,
      )
      const stats =
        body.globalStats === undefined
          ? undefined
          : { ...counts(body.globalStats), commonFields: current.commonFields.size ? current.commonFields : undefined }
      if (!vector && query.scoring === 'dfs' && !stats) invalid('Missing DFS statistics')
      const fields = normalizeSort(query.sort)
      const paths = fields.map(f => f.field)
      const modes = sortModesOf(fields)
      const state = { pin, afterYield: () => requirePinnedState(pin), releaseRetrieval: () => undefined }
      const answer = await manager.publication.read(() => {
        requirePinnedState(pin)
        if (typeof id !== 'string' || !registry.read(id, [])) missing()
        return retrieve(
          { manager, state, index: indexName, query, core, indexBm25: leg.indexBm25 ?? undefined },
          vector,
          leg.limit,
          {
            ...(leg.vector?.rescoreWindow ? { hybrid: { depth: leg.limit } } : {}),
            ...(body.after === undefined ? {} : { searchAfter: '' }),
          },
          stats,
          meter,
          [partitionId],
        )
      })
      requirePinnedState(pin)
      requireBudget(answer.scored.length)
      const types = paths.map(() => undefined)
      const scored = answer.scored.map(row => ({
        docId: row.docId,
        score: row.score,
        sortValues: fields.length ? pin.sortValues(row.docId, paths, types, modes) : null,
      }))
      if (leg.group) current.rankings.set(vector ? 'vector' : 'fulltext', fields.length ? scored.slice() : scored)
      if (body.after !== undefined && vector) invalid('Unexpected merged anchor')
      const { candidates, groups } = mergedPage(scored, fields, body.after, leg.limit, leg.group, pin)
      if (!vector) {
        const kept = candidates.length === scored.length ? undefined : new Set(candidates.map(row => row.docId))
        if (kept && groups) for (const group of groups) for (const row of group.scored) kept.add(row.docId)
        for (const row of answer.scored) {
          if (kept && !kept.has(row.docId)) continue
          current.components.set(row.docId, {
            termFrequencies: row.termFrequencies,
            fieldLengths: row.fieldLengths,
            idf: row.idf,
          })
        }
      }
      return {
        results: [{ partitionId, scored: candidates, totalHits: answer.totalMatched }],
        countExact: answer.matchedExact !== false,
        facets: convertLocalFacetsToWire(answer.facets),
        facetErrorBounds: convertLocalFacetBoundsToWire(answer.facets),
        groups,
      }
    })
    if (typeof id !== 'string' || !registry.read(id, [])) missing()
    await send(result)
  } catch (error) {
    if (operation === 'open' && typeof id === 'string') registry.release(id)
    throw error
  }
}
