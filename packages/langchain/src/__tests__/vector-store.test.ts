import type { FilterExpression } from '@delali/narsil'
import { isNarsilError } from '@delali/narsil/client'
import {
  failureOf,
  type Metric,
  type OracleRecord,
  oracleRanking,
  randomVector,
  seededRandom,
  storedDocuments,
  TARGET_STARTERS,
  type Target,
  temporaryDirectory,
} from '@delali/narsil-vector-store-shared/testing'
import { Document } from '@langchain/core/documents'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NarsilVectorStore } from '../index'
import { metadataMatches, TableEmbeddings } from './table-embeddings'

const DIMENSION = 8
const SOURCES = ['handbook', 'wiki', 'tickets']
const METADATA_SCHEMA = {
  source: 'verbatim',
  page: 'number',
  labels: 'verbatim[]',
  owner: { team: 'verbatim' },
} as const

function corpus(seed: number, count: number, dimension: number): OracleRecord[] {
  const random = seededRandom(seed)
  return Array.from({ length: count }, (_, at) => {
    const metadata: Record<string, unknown> = {}
    if (random() > 0.1) metadata.source = SOURCES[Math.floor(random() * SOURCES.length)]
    if (random() > 0.1) metadata.page = Math.floor(random() * 50)
    metadata.labels = ['urgent', 'draft'].filter(() => random() > 0.5)
    metadata.owner = { team: random() > 0.5 ? 'search' : 'billing' }
    return { id: `passage-${at}`, vector: randomVector(random, dimension), metadata }
  })
}

function textOf(record: OracleRecord): string {
  return `text of ${record.id}`
}

function embeddingsFor(records: readonly OracleRecord[]): TableEmbeddings {
  return new TableEmbeddings(new Map(records.map(record => [textOf(record), record.vector])))
}

function documentsOf(records: readonly OracleRecord[]): Document[] {
  return records.map(record => new Document({ id: record.id, pageContent: textOf(record), metadata: record.metadata }))
}

const FILTERS: Array<FilterExpression | undefined> = [
  undefined,
  { fields: { source: { eq: 'wiki' } } },
  { fields: { source: { in: ['wiki', 'tickets'] }, page: { gte: 10, lt: 30 } } },
  { or: [{ fields: { labels: { eq: 'urgent' } } }, { fields: { page: { lt: 5 } } }] },
  { not: { fields: { source: { eq: 'handbook' } } } },
  { fields: { 'owner.team': { eq: 'search' }, source: { notExists: true } } },
  { and: [{ fields: { page: { exists: true } } }, { not: { fields: { labels: { in: ['draft'] } } } }] },
]

function narsilCode(error: unknown): string | undefined {
  return isNarsilError(error) ? error.code : undefined
}

describe.each(TARGET_STARTERS)('NarsilVectorStore on the %s', (_name, start) => {
  let target: Target

  beforeAll(async () => {
    target = await start({ workers: { enabled: false } })
  })

  afterAll(async () => {
    await target.stop()
  })

  describe.each(['cosine', 'euclidean', 'dotproduct'] as const)('with the %s metric', (metric: Metric) => {
    const records = corpus(metric.length, 180, DIMENSION)
    const embeddings = embeddingsFor(records)
    let store: NarsilVectorStore

    beforeAll(async () => {
      store = await NarsilVectorStore.fromDocuments(documentsOf(records), embeddings, {
        narsil: target.narsil,
        indexName: `passages-${metric}`,
        metric,
        metadataSchema: { ...METADATA_SCHEMA },
      })
    })

    it.each(
      FILTERS.map(filter => [JSON.stringify(filter), filter] as const),
    )('returns the brute-force ranking under the filter %s', async (_label, filter) => {
      const random = seededRandom(JSON.stringify(filter ?? null).length + metric.length)
      for (const k of [4, 50]) {
        const query = randomVector(random, DIMENSION)
        const expected = oracleRanking(records, query, metric, metadata => metadataMatches(metadata, filter), k)
        const results = await store.similaritySearchVectorWithScore(query, k, filter)
        expect(results.map(([document]) => document.id)).toEqual(expected.map(entry => entry.id))
        results.forEach(([document, score], at) => {
          const record = records.find(each => each.id === document.id)
          expect(score).toBeCloseTo(expected[at]?.score ?? Number.NaN, 4)
          expect(document.pageContent).toBe(record === undefined ? undefined : textOf(record))
          expect(document.metadata).toEqual(record?.metadata)
        })
      }
    })

    it('picks among the fetchK nearest documents by relevance alone under a lambda of 1', async () => {
      const [first] = records
      if (first === undefined) throw new Error('The corpus is empty')
      const candidates = new Set(oracleRanking(records, first.vector, metric, () => true, 12).map(entry => entry.id))
      const expected = oracleRanking(records, first.vector, 'cosine', () => true, records.length)
        .filter(entry => candidates.has(entry.id))
        .slice(0, 5)
      const documents = await store.maxMarginalRelevanceSearch(textOf(first), { k: 5, fetchK: 12, lambda: 1 })
      expect(documents.map(document => document.id)).toEqual(expected.map(entry => entry.id))
    })
  })

  describe('writes and deletes that Narsil refuses', () => {
    const indexName = 'guarded-passages'
    const dimension = 512
    const records = corpus(91, 30, dimension)
    const embeddings = embeddingsFor(records)
    let store: NarsilVectorStore

    beforeAll(async () => {
      store = await NarsilVectorStore.fromDocuments(documentsOf(records), embeddings, {
        narsil: target.narsil,
        indexName,
        metadataSchema: { ...METADATA_SCHEMA },
      })
    })

    async function refusedAndUnchanged(action: () => Promise<unknown>, code: string): Promise<void> {
      const before = await storedDocuments(target.engine, indexName)
      expect(narsilCode(await failureOf(action))).toBe(code)
      expect(await storedDocuments(target.engine, indexName)).toEqual(before)
    }

    function replacements(seed: number, count: number): { vectors: number[][]; documents: Document[] } {
      const random = seededRandom(seed)
      const documents = Array.from(
        { length: count },
        (_, at) =>
          new Document({
            id: at < 4 ? `passage-${at}` : `added-${seed}-${at}`,
            pageContent: `replacement ${at}`,
            metadata: { source: 'wiki', page: at },
          }),
      )
      return { vectors: documents.map(() => randomVector(random, dimension)), documents }
    }

    it('refuses a vector of the wrong length anywhere in the batch', async () => {
      const { vectors, documents } = replacements(1, 10)
      vectors[7] = [...(vectors[7] ?? []), 0.5]
      await refusedAndUnchanged(() => store.addVectors(vectors, documents), 'VECTOR_DIMENSION_MISMATCH')
    })

    it('refuses more than 10,000 documents before it embeds any of them', async () => {
      const counting = new TableEmbeddings(new Map())
      const oversized = new NarsilVectorStore(counting, { narsil: target.narsil, indexName })
      const documents = Array.from({ length: 10_001 }, (_, at) => new Document({ pageContent: `oversized ${at}` }))
      await refusedAndUnchanged(() => oversized.addDocuments(documents), 'CONFIG_INVALID')
      expect(counting.embeddedTexts).toBe(0)
    })

    it('refuses a search of an index that does not exist, and creates none', async () => {
      const missing = new NarsilVectorStore(embeddings, { narsil: target.narsil, indexName: 'missing-passages' })
      const before = (await target.engine.listIndexes()).map(index => index.name)
      expect(narsilCode(await failureOf(() => missing.similaritySearchVectorWithScore([1, 2], 3)))).toBe(
        'INDEX_NOT_FOUND',
      )
      const settings = { narsil: target.narsil, indexName: 'missing-passages' }
      expect(narsilCode(await failureOf(() => NarsilVectorStore.fromExistingIndex(embeddings, settings)))).toBe(
        'INDEX_NOT_FOUND',
      )
      expect((await target.engine.listIndexes()).map(index => index.name)).toEqual(before)
    })

    it('refuses a first write that Narsil cannot store, and asks for an explicit drop before other settings', async () => {
      const fresh = new NarsilVectorStore(embeddings, { narsil: target.narsil, indexName: 'first-passages' })
      const { vectors, documents } = replacements(3, 6)
      const before = (await target.engine.listIndexes()).map(index => index.name)
      const shortened = [...vectors]
      shortened[4] = (vectors[4] ?? []).slice(1)
      expect(narsilCode(await failureOf(() => fresh.addVectors(shortened, documents)))).toBe(
        'VECTOR_DIMENSION_MISMATCH',
      )
      const unreadable = documents.map((document, at) =>
        at === 5 ? new Document({ pageContent: document.pageContent, metadata: { page: 1n } }) : document,
      )
      expect(narsilCode(await failureOf(() => fresh.addVectors(vectors, unreadable)))).toBe('DOC_VALIDATION_FAILED')
      expect((await target.engine.listIndexes()).map(index => index.name)).toEqual(before)

      const numbered = {
        narsil: target.narsil,
        indexName: 'first-passages',
        metadataSchema: { page: 'number' },
      } as const
      const romanPages = documents.map(
        (document, at) =>
          new Document({
            id: document.id,
            pageContent: document.pageContent,
            metadata: { page: at === 3 ? 'iv' : at },
          }),
      )
      const engineRefused = new NarsilVectorStore(embeddings, numbered)
      expect(narsilCode(await failureOf(() => engineRefused.addVectors(vectors, romanPages)))).toBe(
        'DOC_VALIDATION_FAILED',
      )
      expect((await target.engine.listIndexes()).map(index => index.name).sort()).toEqual(
        [...before, 'first-passages'].sort(),
      )
      expect(await storedDocuments(target.engine, 'first-passages')).toEqual([])

      const corrected = new NarsilVectorStore(embeddings, { ...numbered, metadataSchema: { page: 'verbatim' } })
      const textPages = romanPages.map(
        document =>
          new Document({
            id: document.id,
            pageContent: document.pageContent,
            metadata: { page: String(document.metadata.page) },
          }),
      )
      const mismatch = await failureOf(() => corrected.addVectors(vectors, textPages))
      expect(narsilCode(mismatch)).toBe('CONFIG_INVALID')
      const advice = mismatch instanceof Error ? mismatch.message : ''
      for (const part of ['"first-passages"', 'metadata.page', 'number', 'verbatim', "dropIndex('first-passages')"]) {
        expect(advice).toContain(part)
      }
      const wider = vectors.map(vector => [...vector, 0.5])
      const widerError = await failureOf(() => corrected.addVectors(wider, textPages))
      expect(narsilCode(widerError)).toBe('VECTOR_DIMENSION_MISMATCH')
      expect(widerError instanceof Error ? widerError.message : '').toContain("dropIndex('first-passages')")
      const euclidean = new NarsilVectorStore(embeddings, { ...numbered, metric: 'euclidean' })
      const metricError = await failureOf(() => euclidean.addVectors(vectors, documents))
      expect(narsilCode(metricError)).toBe('CONFIG_INVALID')
      expect(metricError instanceof Error ? metricError.message : '').toContain('euclidean')
      expect(await storedDocuments(target.engine, 'first-passages')).toEqual([])

      await target.narsil.dropIndex('first-passages')
      await expect(corrected.addVectors(vectors, textPages)).resolves.toHaveLength(documents.length)
      const stored = new Map(await storedDocuments(target.engine, 'first-passages'))
      expect([...stored.keys()].sort()).toEqual(documents.map(document => String(document.id)).sort())
      expect(stored.get(String(documents[3]?.id))?.metadata).toEqual({ page: 'iv' })
    })

    it('refuses a search filter that Narsil cannot answer', async () => {
      const query = randomVector(seededRandom(4), dimension)
      const refusedSearches: Array<[FilterExpression, string]> = [
        [{ fields: { undeclared: { eq: 'x' } } }, 'SEARCH_INVALID_FIELD'],
        [{ source: { eq: 'wiki' } } as unknown as FilterExpression, 'SEARCH_INVALID_FILTER'],
        [{ fields: { page: { gt: 'one' } } } as unknown as FilterExpression, 'SEARCH_INVALID_FILTER'],
      ]
      for (const [filter, code] of refusedSearches) {
        expect(narsilCode(await failureOf(() => store.similaritySearchVectorWithScore(query, 3, filter)))).toBe(code)
      }
    })

    it('refuses a filter that Narsil cannot answer, and deletes nothing with it', async () => {
      await refusedAndUnchanged(
        () => store.delete({ filter: { fields: { undeclared: { eq: 'x' } } } }),
        'SEARCH_INVALID_FIELD',
      )
      await refusedAndUnchanged(
        () => store.delete({ filter: { source: { eq: 'wiki' } } as unknown as FilterExpression }),
        'SEARCH_INVALID_FILTER',
      )
      await refusedAndUnchanged(() => store.delete({ filter: { and: [], fields: {} } }), 'SEARCH_INVALID_FILTER')
      const absentSource: Record<string, unknown> = {}
      const matchEverything = [
        { fields: { source: { eq: absentSource.source } } },
        { fields: { source: {} } },
        { fields: { source: undefined } },
        { and: [{}] },
        { or: [{}] },
        { not: { not: {} } },
        { not: { fields: { source: { in: [] } } } },
        { not: { fields: { labels: { matchesAny: [] } } } },
        { fields: { labels: { size: {} } } },
        { fields: { source: { caseFold: true } } },
        { or: [{ fields: { source: { eq: 'wiki' } } }, { and: [] }] },
      ] as unknown as FilterExpression[]
      for (const filter of matchEverything) {
        await refusedAndUnchanged(() => store.delete({ filter }), 'SEARCH_INVALID_FILTER')
      }
    })

    it('undoes every request of a write when Narsil refuses a document in a later request', async () => {
      const chunked = new NarsilVectorStore(embeddings, { narsil: target.narsil, indexName, maxRequestBytes: 65_536 })
      const { vectors, documents } = replacements(2, 24)
      const refused = documents[21]
      if (refused !== undefined) refused.metadata = { page: 'not a number' }
      await refusedAndUnchanged(() => chunked.addVectors(vectors, documents), 'DOC_VALIDATION_FAILED')
    })

    it('deletes by id and by filter, and later searches skip exactly those documents', async () => {
      const query = randomVector(seededRandom(5), dimension)
      await store.delete({ ids: ['passage-1', 'passage-2', 'never-written'] })
      await store.delete({ filter: { fields: { source: { eq: 'tickets' } } } })
      const remaining = records.filter(
        record => !['passage-1', 'passage-2'].includes(record.id) && record.metadata.source !== 'tickets',
      )
      const expected = oracleRanking(remaining, query, 'cosine', () => true, 30)
      const results = await store.similaritySearchVectorWithScore(query, 30)
      expect(results.map(([document]) => document.id)).toEqual(expected.map(entry => entry.id))
    })
  })
})

describe.each(TARGET_STARTERS)('NarsilVectorStore across a restart of the %s', (_name, start) => {
  it('answers from the documents that it wrote before the restart', async () => {
    const directory = temporaryDirectory()
    const records = corpus(77, 60, DIMENSION)
    const embeddings = embeddingsFor(records)
    const query = randomVector(seededRandom(78), DIMENSION)
    const filter: FilterExpression = { fields: { source: { eq: 'handbook' } } }
    const expected = oracleRanking(records, query, 'cosine', metadata => metadataMatches(metadata, filter), 5)
    try {
      const first = await start({ durability: { directory: directory.path }, workers: { enabled: false } })
      try {
        await NarsilVectorStore.fromDocuments(documentsOf(records), embeddings, {
          narsil: first.narsil,
          indexName: 'durable-passages',
          metadataSchema: { source: 'verbatim' },
        })
      } finally {
        await first.stop()
      }
      const second = await start({ durability: { directory: directory.path }, workers: { enabled: false } })
      try {
        const store = await NarsilVectorStore.fromExistingIndex(embeddings, {
          narsil: second.narsil,
          indexName: 'durable-passages',
        })
        const results = await store.similaritySearchVectorWithScore(query, 5, filter)
        expect(results.map(([document]) => document.id)).toEqual(expected.map(entry => entry.id))
      } finally {
        await second.stop()
      }
    } finally {
      directory.remove()
    }
  })
})
