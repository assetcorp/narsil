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
  const defaults = new Set(targets.map(t => t.target.query.term ?? t.target.query.vector?.text))
  if (config.query === undefined && defaults.size !== 1)
    throw new NarsilError(ErrorCodes.RERANK_CONFIG_INVALID, 'Provide a common rerank query')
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
  return {
    window,
    async reorder(hits: Candidate[]) {
      const texts = hits
        .slice(0, window)
        .map(hit =>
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
      const ranked = hits.map((hit, i) => ({ ...hit, id: String(i) }))
      return code
        .reorderByRerank(ranked, texts.length, scores, (a, b) => compareIdentity(hits[Number(a)], hits[Number(b)]))
        .map(row => ({ ...hits[Number(row.id)], score: row.score }))
    },
  }
}

export async function place(hits: Candidate[], targets: Target[], merge: MergeOptions) {
  const pins: Candidate[] = []
  const entries: Array<{ docId: string; position: number }> = []
  const placed = new Set<string>()
  for (const pin of merge.pinned ?? []) {
    const source = targets.find(t => t.index === pin.index)
    if (!source || source.permittedPins?.has(pin.docId) === false || !(source.reads ?? source.state.pin).has(pin.docId))
      continue
    const hit = { source, id: pin.docId, document: {}, score: 0 }
    const docId = identity(hit)
    if (placed.has(docId)) continue
    placed.add(docId)
    pins.push(hit)
    entries.push({ docId, position: pin.position })
  }
  if (!pins.length) return { hits, placed, extra: 0 }
  const { pinnedOrder } = await importOptionalReads()
  const { order, ranked } = pinnedOrder(hits.map(identity), entries, merge.hybrid?.depth ?? null)
  const extra = ranked.reduce(
    (n, at, i) => n + Number(at < 0 && entries[i].position < (merge.hybrid?.depth ?? Infinity)),
    0,
  )
  return { hits: Array.from(order, i => (i < 0 ? pins[-i - 1] : hits[i])), placed, extra }
}
