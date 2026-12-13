import type { PartitionIndex } from '../core/partition'
import { partitionDocumentFrequency } from '../core/partition/document-frequency'
import type { SynonymLookup } from '../core/synonyms/types'
import { tokenize } from '../core/tokenizer'
import { analyseQueryPhrases } from '../search/phrase-code'
import type { InvalidationAdapter } from '../types/adapters'
import type { GlobalStatistics } from '../types/internal'
import type { LanguageModule } from '../types/language'
import type { CustomTokenizer, StopWordOverride } from '../types/schema'
import { addReachedTokens, type QueryExpansion } from './expanded-tokens'
import type { PartitionManager } from './manager'
import { partitionsIn } from './partition-selection'

export interface QueryTermAnalysis {
  stopWords?: StopWordOverride
  customTokenizer?: CustomTokenizer
  synonyms?: SynonymLookup | null
  folds?: boolean
}

function analysedQueryTokens(term: string, language: LanguageModule, analysis: QueryTermAnalysis): Set<string> {
  const quoted = analyseQueryPhrases(term, language, analysis)
  const words = quoted?.words ?? term
  const unique = new Set<string>()
  if (quoted === null || words.trim().length > 0) {
    const { tokens } = tokenize(words, language, {
      stem: true,
      removeStopWords: true,
      customTokenizer: analysis.customTokenizer,
      stopWordOverride: analysis.stopWords,
    })
    for (const { token } of tokens) {
      unique.add(token)
    }
  }
  for (const synonym of analysis.synonyms?.expand(unique)?.tokens ?? []) unique.add(synonym)
  for (const phrase of quoted?.phrases ?? []) {
    for (const token of phrase.tokens) unique.add(token)
  }
  return unique
}

function copyNumericRecord(source: Record<string, number>): Record<string, number> {
  const copy: Record<string, number> = Object.create(null)
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      copy[key] = value
    }
  }
  return copy
}

export function sanitizeGlobalStats(stats: GlobalStatistics): GlobalStatistics {
  return {
    totalDocuments:
      typeof stats.totalDocuments === 'number' && Number.isFinite(stats.totalDocuments) ? stats.totalDocuments : 0,
    docFrequencies: copyNumericRecord(stats.docFrequencies),
    totalFieldLengths: copyNumericRecord(stats.totalFieldLengths),
    averageFieldLengths: copyNumericRecord(stats.averageFieldLengths),
    ...(stats.commonFields instanceof Map ? { commonFields: stats.commonFields } : {}),
    ...(stats.merged === true ? { merged: true as const } : {}),
  }
}

export function queryStatTokens(
  term: string,
  language: LanguageModule,
  analysis: QueryTermAnalysis,
  reached?: { partitions: readonly PartitionIndex[]; expansion: QueryExpansion },
): Set<string> {
  const tokens = analysedQueryTokens(term, language, analysis)
  if (reached !== undefined) addReachedTokens(tokens, reached.partitions, term, reached.expansion, language, analysis)
  return tokens
}

export function pruneStatsToTokens(stats: GlobalStatistics, tokens: ReadonlySet<string>): GlobalStatistics {
  const docFrequencies: Record<string, number> = Object.create(null)
  for (const token of tokens) {
    if (Object.hasOwn(stats.docFrequencies, token)) {
      docFrequencies[token] = stats.docFrequencies[token]
    }
  }
  return {
    totalDocuments: stats.totalDocuments,
    docFrequencies,
    totalFieldLengths: stats.totalFieldLengths,
    averageFieldLengths: stats.averageFieldLengths,
  }
}

export interface QueryStatsScope {
  expansion?: QueryExpansion
  tokens?: readonly string[]
}

export interface QueryTermStats extends GlobalStatistics {
  expanded: string[]
}

export function collectQueryTermStats(
  manager: PartitionManager,
  term: string,
  language: LanguageModule,
  analysis: QueryTermAnalysis,
  partitionIds?: number[],
  scope?: QueryStatsScope,
): QueryTermStats {
  const queryTokens = analysedQueryTokens(term, language, analysis)
  let totalDocuments = 0
  const docFrequencies: Record<string, number> = Object.create(null)
  const totalFieldLengths: Record<string, number> = Object.create(null)

  const statsPartitions = partitionsIn(manager, partitionIds)
  for (const token of scope?.tokens ?? []) queryTokens.add(token)
  const expanded =
    scope?.expansion === undefined
      ? []
      : addReachedTokens(queryTokens, statsPartitions, term, scope.expansion, language, analysis)

  for (const partition of statsPartitions) {
    const stats = partition.stats
    totalDocuments += stats.totalDocuments
    for (const [field, length] of Object.entries(stats.totalFieldLengths)) {
      totalFieldLengths[field] = (totalFieldLengths[field] ?? 0) + length
    }
    const states = partition.readStates()
    for (const token of queryTokens) {
      const documents = partitionDocumentFrequency(states, token)
      if (documents > 0) docFrequencies[token] = (docFrequencies[token] ?? 0) + documents
    }
  }

  const averageFieldLengths: Record<string, number> = Object.create(null)
  if (totalDocuments > 0) {
    for (const [field, totalLength] of Object.entries(totalFieldLengths)) {
      averageFieldLengths[field] = totalLength / totalDocuments
    }
  }

  return { totalDocuments, docFrequencies, totalFieldLengths, averageFieldLengths, expanded }
}

export function collectGlobalStats(manager: PartitionManager): GlobalStatistics {
  const aggregate = manager.getAggregateStats()
  const averageFieldLengths: Record<string, number> = Object.create(null)

  if (aggregate.totalDocuments > 0) {
    for (const [field, totalLength] of Object.entries(aggregate.totalFieldLengths)) {
      averageFieldLengths[field] = totalLength / aggregate.totalDocuments
    }
  }

  return {
    totalDocuments: aggregate.totalDocuments,
    docFrequencies: aggregate.docFrequencies,
    totalFieldLengths: aggregate.totalFieldLengths,
    averageFieldLengths,
  }
}

export function mergePartitionStats(
  statsArray: Array<{
    totalDocuments: number
    docFrequencies: Record<string, number>
    totalFieldLengths: Record<string, number>
  }>,
): GlobalStatistics {
  let totalDocuments = 0
  const docFrequencies: Record<string, number> = Object.create(null)
  const totalFieldLengths: Record<string, number> = Object.create(null)

  for (const stats of statsArray) {
    totalDocuments += stats.totalDocuments

    for (const [term, freq] of Object.entries(stats.docFrequencies)) {
      docFrequencies[term] = (docFrequencies[term] ?? 0) + freq
    }

    for (const [field, length] of Object.entries(stats.totalFieldLengths)) {
      totalFieldLengths[field] = (totalFieldLengths[field] ?? 0) + length
    }
  }

  const averageFieldLengths: Record<string, number> = Object.create(null)

  if (totalDocuments > 0) {
    for (const [field, totalLength] of Object.entries(totalFieldLengths)) {
      averageFieldLengths[field] = totalLength / totalDocuments
    }
  }

  return {
    totalDocuments,
    docFrequencies,
    totalFieldLengths,
    averageFieldLengths,
  }
}

export function setupStatisticsBroadcast(
  manager: PartitionManager,
  invalidation: InvalidationAdapter,
  instanceId: string,
  interval: number,
): { shutdown: () => void } {
  const handle = setInterval(() => {
    const aggregate = manager.statisticsMessage()
    invalidation.publish({
      type: 'statistics',
      indexName: manager.indexName,
      instanceId,
      stats: {
        totalDocs: aggregate.totalDocuments,
        docFrequencies: aggregate.docFrequencies,
        totalFieldLengths: aggregate.totalFieldLengths,
      },
    })
  }, interval)

  return {
    shutdown() {
      clearInterval(handle)
    },
  }
}
