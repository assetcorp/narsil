import { multiSearchCore } from '#platform/multi-search-core'
import {
  compareCodePoints,
  ErrorCodes,
  isWordIndexedFieldType,
  mergeBM25Levels,
  NarsilError,
  partitionDocumentFrequency,
  partitionsIn,
  queryStatTokens,
} from '#platform/multi-search-host'
import { DEFAULT_BM25_B, DEFAULT_BM25_K1 } from '../core/constants'
import { DEFAULT_FUZZY_PREFIX_LENGTH } from '../search/constants'
import type { GlobalStatistics } from '../types/internal'
import { requireBudget } from './independent'
import { incompatible } from './request'
import type { Target } from './targets'

function overflow(): never {
  throw new NarsilError(ErrorCodes.SEARCH_TOTAL_OVERFLOW, 'A search total exceeds the exact integer range')
}
export function add(total: number, part: number) {
  if (!Number.isSafeInteger(part) || part < 0 || part > Number.MAX_SAFE_INTEGER - total) overflow()
  return total + part
}

export function sumCounts(parts: number[]) {
  const native = multiSearchCore()
  if (!native?.sumStatistics) return parts.reduce(add, 0)
  const values = BigUint64Array.from(parts, part => BigInt(add(0, part)))
  const total = new BigUint64Array(1)
  if (native.sumStatistics(values, total) !== 0) overflow()
  return Number(total[0])
}

function signature(t: Target) {
  const { query: q, entry, manager } = t
  const bm = mergeBM25Levels(q.bm25, t.indexBm25 ?? entry.config.bm25)
  const fields = (q.fields ?? Object.keys(t.schema).filter(path => isWordIndexedFieldType(t.schema[path])))
    .map(path => {
      const params = bm?.fields?.[path]
      return [
        t.common(path),
        q.boost?.[path] ?? 1,
        params?.k1 ?? bm?.k1 ?? DEFAULT_BM25_K1,
        params?.b ?? bm?.b ?? DEFAULT_BM25_B,
      ] as const
    })
    .sort((a, b) => compareCodePoints(a[0], b[0]))
  const stops = manager.analysis.stopWords
  return JSON.stringify([
    q.term ?? '',
    entry.language.name,
    entry.language.revision,
    entry.analysisRevision,
    t.folds,
    entry.config.tokenizer,
    stops instanceof Set ? [...stops].sort() : entry.config.stopWords,
    entry.synonyms,
    entry.config.synonyms,
    q.exact ?? false,
    q.tolerance ?? 0,
    q.prefixLength ?? DEFAULT_FUZZY_PREFIX_LENGTH,
    q.prefix ?? false,
    q.partialWords ?? false,
    q.termMatch ?? 'any',
    fields,
  ])
}

function analysis(t: Target) {
  return { ...t.manager.analysis, synonyms: t.manager.synonyms, folds: t.folds }
}

type Counts = Pick<GlobalStatistics, 'totalDocuments' | 'docFrequencies' | 'totalFieldLengths'>
export function statistics(targets: Target[], collected?: Map<Target, Counts[]>): Map<Target, GlobalStatistics> {
  const sources = targets.filter(t => t.shared)
  const result = new Map<Target, GlobalStatistics>()
  if (!sources.length) return result
  const first = signature(sources[0])
  const terms = new Set<string>()
  for (const t of sources) {
    if (signature(t) !== first || t.manager.analysis.customTokenizer !== sources[0].manager.analysis.customTokenizer)
      incompatible('Keyword scores need compatible analysis, terms, fields, and BM25 settings')
    if (collected) {
      for (const row of collected.get(t) ?? []) for (const token of Object.keys(row.docFrequencies)) terms.add(token)
      continue
    }
    const reached = queryStatTokens(t.query.term ?? '', t.manager.language, analysis(t), {
      partitions: partitionsIn(t.manager, undefined),
      expansion: { options: t.query, schema: t.manager.schema },
    })
    for (const token of reached) terms.add(token)
  }
  const partitions = sources.reduce((count, t) => count + (collected?.get(t)?.length ?? t.manager.partitionCount), 0)
  requireBudget((terms.size + 1) * partitions)
  const tokens = [...terms]
  const fields = new Set<string>()
  const rows = sources.flatMap(t => {
    const inputs =
      collected?.get(t) ??
      partitionsIn(t.manager).map(partition => {
        const { totalDocuments, totalFieldLengths } = partition.stats
        const states = partition.readStates()
        const docFrequencies: Record<string, number> = Object.create(null)
        for (const token of tokens) docFrequencies[token] = partitionDocumentFrequency(states, token)
        return { totalDocuments, totalFieldLengths, docFrequencies }
      })
    return inputs.map(stats => {
      const lengths = new Map<string, number>()
      for (const [field, length] of Object.entries(stats.totalFieldLengths)) {
        const name = t.common(field)
        fields.add(name)
        lengths.set(name, length)
      }
      return { stats, lengths }
    })
  })
  const width = 1 + tokens.length + fields.size
  requireBudget(width * rows.length)
  const native = multiSearchCore()
  const parts = native?.sumStatistics ? new BigUint64Array(width * rows.length) : null
  const totals = new Float64Array(width)
  let at = 0
  function push(value: number) {
    if (parts) parts[at] = BigInt(add(0, value))
    else totals[at % width] = add(totals[at % width], value)
    at++
  }
  for (const { stats, lengths } of rows) {
    push(stats.totalDocuments)
    for (const term of tokens) push(stats.docFrequencies[term] ?? 0)
    for (const field of fields) push(lengths.get(field) ?? 0)
  }
  if (parts && native?.sumStatistics) {
    const sums = new BigUint64Array(width)
    if (native.sumStatistics(parts, sums) !== 0) overflow()
    for (let i = 0; i < width; i++) totals[i] = Number(sums[i])
  }
  const totalDocuments = totals[0]
  const docFrequencies = Object.fromEntries(tokens.map((term, i) => [term, totals[i + 1]]))
  for (const t of sources) {
    const totalFieldLengths: Record<string, number> = Object.create(null)
    const averageFieldLengths: Record<string, number> = Object.create(null)
    let i = 1 + tokens.length
    for (const field of fields) {
      const path = t.local(field)
      const total = totals[i++]
      totalFieldLengths[path] = total
      averageFieldLengths[path] = totalDocuments === 0 ? 0 : total / totalDocuments
    }
    result.set(t, { totalDocuments, docFrequencies, totalFieldLengths, averageFieldLengths })
  }
  return result
}

export function weights(count: number, weight: number, k: number) {
  const values = new Float64Array(count)
  const native = multiSearchCore()
  if (native?.rankWeights) {
    if (native.rankWeights(weight, k, values) !== 0) incompatible('Invalid rank weights')
  } else for (let i = 0; i < count; i++) values[i] = weight / (k + i + 1)
  return values
}
