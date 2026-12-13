import { multiSearchCore } from '#platform/multi-search-core'
import {
  ErrorCodes,
  fillHits,
  importOptionalReads,
  loadRerankRuntime,
  NarsilError,
  runtimeHost,
} from '#platform/multi-search-host'
import type { EngineCore } from '../engine/core'
import type { IndexedHit, MergeOptions } from '../types/multi-search'
import type { GroupConfig } from '../types/search'
import { nativeRanks } from './identities'
import { type Candidate, compareIdentity, identity } from './rank'
import type { Target } from './targets'

export function project(hits: Candidate[], targets: Target[], merge: MergeOptions): IndexedHit[] {
  const page = hits.map(({ source, key: _, ...hit }) => {
    if (hit.scoreComponents && source.scores) hit.scoreComponents = source.scores.get(hit.id) ?? hit.scoreComponents
    if (merge.sort && merge.includeScores !== true) delete hit.score
    return { ...hit, index: source.index }
  })
  for (const t of targets) {
    const selected = page.filter(hit => hit.index === t.index)
    if (!selected.length) continue
    const { manager } = t
    fillHits(selected, undefined, t.query, t.projection, t.reads ?? t.state.pin, {
      language: manager.language,
      analysis: manager.analysis,
      schema: manager.schema,
      synonyms: manager.synonyms,
      folds: t.folds,
    })
  }
  return page
}

export async function groupHits(ranked: Candidate[], targets: Target[], merge: MergeOptions, group: GroupConfig) {
  const code = await importOptionalReads()
  const hits = ranked.map((hit, i) => ({
    ...hit,
    id: String(i).padStart(String(ranked.length).length, '0'),
    score: hit.score,
  }))
  const groups = code.applyGrouping(hits, group, {
    ordered: !!merge.sort,
    idRanks: nativeRanks(ranked),
    fieldValues: (id, fields) => {
      const hit = ranked[Number(id)]
      return (hit.source.reads ?? hit.source.state.pin).fieldValues(hit.id, fields.map(hit.source.local))
    },
    storedFields: (id, fields) => {
      const hit = ranked[Number(id)]
      return (hit.source.reads ?? hit.source.state.pin).storedFields(hit.id, fields.map(hit.source.local))
    },
    document: id => {
      const hit = ranked[Number(id)]
      return (hit.source.reads ?? hit.source.state.pin).get(hit.id)
    },
  })
  if (!group.reduce) {
    const kept = groups.flatMap(g => g.hits.map(hit => ranked[Number(hit.id)]))
    for (const target of targets)
      if (target.fetch)
        await target.fetch(
          kept.filter(hit => hit.source === target).map(hit => hit.id),
          true,
        )
  }
  return groups.map(g => ({
    ...g,
    hits: project(
      g.hits.map(hit => ranked[Number(hit.id)]),
      targets,
      merge,
    ),
  }))
}

export async function reranker(core: EngineCore, targets: Target[], merge: MergeOptions, signal: AbortSignal) {
  const config = merge.rerank
  if (!config) return undefined
  const code = await loadRerankRuntime()
  const resolved = targets.map(t =>
    code.resolveRerankParams(
      {
        ...t.target.query,
        rerank: { ...config, fields: Array.isArray(config.fields) ? config.fields.map(t.local) : config.fields },
      },
      t.manager.schema,
      core.rerankSettings.maxWindow,
      merge.hybrid?.depth,
      runtimeHost,
    ),
  )
  const { adapter, window, query } = resolved[0]
  if (resolved.some(entry => entry.query !== query))
    throw new NarsilError(ErrorCodes.RERANK_CONFIG_INVALID, 'Provide a common rerank query')
  return {
    window,
    async reorder(hits: Candidate[], hasPage: boolean) {
      const candidates = hasPage ? hits.slice(0, window) : []
      const texts = candidates.map(hit =>
        code.rerankTextOf(
          (hit.source.reads ?? hit.source.state.pin).fieldValues(hit.id, resolved[hit.source.position].fields),
        ),
      )
      const outside = targets
        .slice()
        .sort((a, b) => a.lockOrder - b.lockOrder)
        .reduce<() => ReturnType<typeof code.rerankOnHost>>(
          (call, target) => () => target.outside(call),
          () => code.rerankOnHost(core, adapter, query, texts, signal),
        )
      const scores = await outside()
      if (!scores.length) return hits
      const native = multiSearchCore()
      const ranks = native?.rerank && nativeRanks(candidates)
      if (native?.rerank && ranks) {
        const order = new Uint32Array(hits.length)
        const values = new Float64Array(hits.length)
        const first = Float64Array.from(hits, hit => hit.score ?? 0)
        if (native.rerank(first, Float64Array.from(scores), ranks, order, values) !== hits.length)
          throw new NarsilError(ErrorCodes.RERANK_FAILED, 'Cannot order reranked hits')
        return Array.from(order, (at, i) => ({ ...hits[at], score: values[i] }))
      }
      const ranked = hits.map((hit, i) => ({ ...hit, id: String(i) }))
      return code
        .reorderByRerank(ranked, texts.length, scores, (a, b) => compareIdentity(hits[Number(a)], hits[Number(b)]))
        .map(row => ({ ...hits[Number(row.id)], score: row.score }))
    },
  }
}

export async function place(hits: Candidate[], targets: Target[], merge: MergeOptions) {
  const pins: Candidate[] = []
  const positions: number[] = []
  const placed = new Set<Candidate>()
  const depth = merge.hybrid?.depth
  const core = multiSearchCore()
  const seen = core?.placeMergedPins && core.identityRanks ? undefined : new Set<string>()
  for (const pin of merge.pinned ?? []) {
    const source = targets.find(t => t.index === pin.index)
    if (!source || source.permittedPins?.has(pin.docId) === false || !(source.reads ?? source.state.pin).has(pin.docId))
      continue
    const hit = { source, id: pin.docId, document: {}, score: 0 }
    if (seen) {
      const key = identity(hit)
      if (seen.has(key)) continue
      seen.add(key)
    }
    pins.push(hit)
    positions.push(pin.position)
  }
  if (!pins.length) return { hits, placed, extra: 0 }
  let order: Int32Array
  let extra: number
  const ranks = !seen && nativeRanks([...hits, ...pins])
  if (core?.placeMergedPins && ranks) {
    const output = new Int32Array(2 + ranks.length)
    const status = core.placeMergedPins(ranks, BigUint64Array.from(positions, BigInt), depth ?? 0, output)
    if (status !== 0) throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Invalid merged pins', { status })
    order = output.subarray(2, 2 + output[0])
    extra = output[1]
  } else {
    const { pinnedOrder } = await importOptionalReads()
    const entries = pins.map((pin, i) => ({ docId: identity(pin), position: positions[i] }))
    const result = pinnedOrder(hits.map(identity), entries, depth ?? null)
    order = result.order
    extra = result.ranked.reduce((n, at, i) => n + Number(at < 0 && positions[i] < (depth ?? Infinity)), 0)
  }
  const ordered = Array.from(order, i => {
    if (i >= 0) return hits[i]
    const pin = pins[-i - 1]
    placed.add(pin)
    return pin
  })
  return { hits: ordered, placed, extra }
}
