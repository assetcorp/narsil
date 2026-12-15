import { isNarsilError } from '@delali/narsil/client'
import {
  failureOf,
  type Metric,
  type OracleRecord,
  oracleRanking,
  randomVector,
  seededRandom,
  startServer,
  storedDocuments,
  TARGET_STARTERS,
  type Target,
  temporaryDirectory,
} from '@delali/narsil-vector-store-shared/testing'
import { MastraError } from '@mastra/core/error'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NarsilVector, type NarsilVectorFilter } from '../index'
import { mongoMatches } from './mongo-oracle'

const DIMENSION = 8
const RECORD_COUNT = 240
const CATEGORIES = ['a', 'b', 'c']
const TAGS = ['x', 'y', 'z']
const TITLES = ['alpha', 'Alder', 'beta', 'gamma', 'ALMOND', 'delta']
const METADATA_SCHEMA = {
  category: 'verbatim',
  year: 'number',
  tags: 'verbatim[]',
  title: 'verbatim',
  flag: 'boolean',
  nested: { level: 'number' },
} as const

function corpus(seed: number, count: number, dimension: number): OracleRecord[] {
  const random = seededRandom(seed)
  return Array.from({ length: count }, (_, at) => {
    const metadata: Record<string, unknown> = { text: `passage ${at}` }
    if (random() > 0.1) metadata.category = CATEGORIES[Math.floor(random() * CATEGORIES.length)]
    if (random() > 0.1) metadata.year = 2000 + Math.floor(random() * 25)
    metadata.tags = TAGS.filter(() => random() > 0.5)
    metadata.title = TITLES[Math.floor(random() * TITLES.length)]
    metadata.flag = random() > 0.5
    metadata.nested = { level: Math.floor(random() * 5) }
    return { id: `doc-${at}`, vector: randomVector(random, dimension), metadata }
  })
}

const FILTERS: Array<Record<string, unknown> | undefined> = [
  undefined,
  { category: 'a' },
  { category: { $ne: 'a' } },
  { category: { $in: ['a', 'c'] } },
  { category: { $nin: ['a'] } },
  { year: { $gte: 2010, $lt: 2020 } },
  { year: { $in: [2001, 2002, 2003] } },
  { $or: [{ category: 'b' }, { year: { $gt: 2020 } }] },
  { $nor: [{ category: 'a' }, { flag: true }] },
  { $and: [{ flag: false }, { 'nested.level': { $lte: 2 } }] },
  { tags: { $all: ['x', 'y'] } },
  { tags: 'z' },
  { category: { $exists: false } },
  { title: { $regex: '^al', $options: 'i' } },
  { $not: { year: { $lt: 2005 } } },
  { category: { $in: [] } },
]

function causeCode(error: unknown): string | undefined {
  const cause = error instanceof MastraError ? error.cause : error
  return isNarsilError(cause) ? cause.code : undefined
}

describe.each(TARGET_STARTERS)('NarsilVector on the %s', (_name, start) => {
  let target: Target
  let vector: NarsilVector
  const records = corpus(17, RECORD_COUNT, DIMENSION)

  beforeAll(async () => {
    target = await start({ workers: { enabled: false } })
    vector = new NarsilVector({ id: 'narsil', narsil: target.narsil })
  })

  afterAll(async () => {
    await target.stop()
  })

  describe.each(['cosine', 'euclidean', 'dotproduct'] as const)('with the %s metric', (metric: Metric) => {
    const indexName = `ranked-${metric}`

    beforeAll(async () => {
      await vector.createIndex({ indexName, dimension: DIMENSION, metric, metadataSchema: { ...METADATA_SCHEMA } })
      const ids = await vector.upsert({
        indexName,
        vectors: records.map(record => record.vector),
        metadata: records.map(record => record.metadata),
        ids: records.map(record => record.id),
      })
      expect(ids).toEqual(records.map(record => record.id))
    })

    it('describes the index with its dimension, metric, and count', async () => {
      await expect(vector.describeIndex({ indexName })).resolves.toEqual({
        dimension: DIMENSION,
        count: RECORD_COUNT,
        metric,
      })
    })

    it.each(
      FILTERS.map(filter => [JSON.stringify(filter), filter] as const),
    )('returns the brute-force ranking under the filter %s', async (_label, filter) => {
      const random = seededRandom(metric.length * 1000 + JSON.stringify(filter ?? null).length)
      for (const topK of [10, 60]) {
        const query = randomVector(random, DIMENSION)
        const expected = oracleRanking(records, query, metric, metadata => mongoMatches(metadata, filter ?? {}), topK)
        const results = await vector.query({
          indexName,
          queryVector: query,
          topK,
          ...(filter === undefined ? {} : { filter: filter as NarsilVectorFilter }),
        })
        expect(results.map(result => result.id)).toEqual(expected.map(entry => entry.id))
        results.forEach((result, at) => {
          expect(result.score).toBeCloseTo(expected[at]?.score ?? Number.NaN, 4)
          expect(result.metadata).toEqual(records.find(record => record.id === result.id)?.metadata)
        })
      }
    })
  })

  describe('writes that Narsil refuses', () => {
    const indexName = 'guarded'
    const dimension = 512
    const seeded = corpus(29, 30, dimension)

    beforeAll(async () => {
      await vector.createIndex({ indexName, dimension, metadataSchema: { ...METADATA_SCHEMA } })
      await vector.upsert({
        indexName,
        vectors: seeded.map(record => record.vector),
        metadata: seeded.map(record => record.metadata),
        ids: seeded.map(record => record.id),
      })
    })

    async function refusedAndUnchanged(action: () => Promise<unknown>, code: string): Promise<void> {
      const before = await storedDocuments(target.engine, indexName)
      expect(causeCode(await failureOf(action))).toBe(code)
      expect(await storedDocuments(target.engine, indexName)).toEqual(before)
    }

    function batch(seed: number, count: number): OracleRecord[] {
      const random = seededRandom(seed)
      return Array.from({ length: count }, (_, at) => ({
        id: at < 4 ? `doc-${at}` : `new-${seed}-${at}`,
        vector: randomVector(random, dimension),
        metadata: { category: 'b', year: 2001 + at },
      }))
    }

    it('refuses a vector of the wrong length anywhere in the batch', async () => {
      const writes = batch(1, 12)
      const vectors = writes.map(write => write.vector)
      vectors[9] = vectors[9]?.slice(1) ?? []
      await refusedAndUnchanged(
        () => vector.upsert({ indexName, vectors, ids: writes.map(write => write.id) }),
        'VECTOR_DIMENSION_MISMATCH',
      )
    })

    it('refuses a vector that holds a value other than a finite number', async () => {
      const writes = batch(2, 6)
      const vectors = writes.map(write => [...write.vector])
      const poisoned = vectors[5]
      if (poisoned !== undefined) poisoned[100] = Number.POSITIVE_INFINITY
      await refusedAndUnchanged(
        () => vector.upsert({ indexName, vectors, ids: writes.map(write => write.id) }),
        'DOC_VALIDATION_FAILED',
      )
    })

    it('refuses a batch above 10,000 vectors before it writes any of them', async () => {
      const random = seededRandom(3)
      const vectors = Array.from({ length: 10_001 }, () => randomVector(random, dimension))
      await refusedAndUnchanged(() => vector.upsert({ indexName, vectors }), 'CONFIG_INVALID')
    })

    it('refuses a write to an index that does not exist, and creates none', async () => {
      const before = await vector.listIndexes()
      const error = await failureOf(() => vector.upsert({ indexName: 'missing-index', vectors: [[1, 2, 3]] }))
      expect(causeCode(error)).toBe('INDEX_NOT_FOUND')
      expect(causeCode(await failureOf(() => vector.query({ indexName: 'missing-index', queryVector: [1] })))).toBe(
        'INDEX_NOT_FOUND',
      )
      expect(await vector.listIndexes()).toEqual(before)
    })

    it('refuses a filter that Narsil cannot answer, and deletes nothing with it', async () => {
      const elemMatch = { tags: { $elemMatch: { $eq: 'x' } } } as unknown as NarsilVectorFilter
      await refusedAndUnchanged(() => vector.deleteVectors({ indexName, filter: elemMatch }), 'SEARCH_INVALID_FILTER')
      await refusedAndUnchanged(
        () => vector.deleteVectors({ indexName, filter: { undeclared: 'x' } }),
        'SEARCH_INVALID_FIELD',
      )
      await refusedAndUnchanged(
        () =>
          vector.upsert({
            indexName,
            vectors: [seeded[0]?.vector ?? []],
            ids: ['doc-0'],
            deleteFilter: { title: { $regex: 'a', $options: 'm' } },
          }),
        'SEARCH_INVALID_FILTER',
      )
      const matchEverything = [
        { $and: [{}] },
        { $or: [{}] },
        { $not: { $not: {} } },
        { category: { $nin: [] } },
        { $or: [{ category: 'a' }, { $and: [{}] }] },
      ] as unknown as NarsilVectorFilter[]
      for (const filter of matchEverything) {
        await refusedAndUnchanged(() => vector.deleteVectors({ indexName, filter }), 'SEARCH_INVALID_FILTER')
        await refusedAndUnchanged(
          () => vector.updateVector({ indexName, filter, update: { metadata: { category: 'c' } } }),
          'SEARCH_INVALID_FILTER',
        )
        await refusedAndUnchanged(
          () => vector.upsert({ indexName, vectors: [seeded[0]?.vector ?? []], ids: ['doc-0'], deleteFilter: filter }),
          'SEARCH_INVALID_FILTER',
        )
      }
      const before = await storedDocuments(target.engine, indexName)
      await vector.deleteVectors({ indexName, filter: { category: { $in: [] } } })
      expect(await storedDocuments(target.engine, indexName)).toEqual(before)
    })

    it('undoes every request of a write when Narsil refuses a document in a later request', async () => {
      const chunked = new NarsilVector({ id: 'chunked', narsil: target.narsil, maxRequestBytes: 65_536 })
      const writes = batch(4, 24)
      const metadata = writes.map(write => write.metadata)
      metadata[22] = { year: 'not a number' }
      await refusedAndUnchanged(
        () =>
          chunked.upsert({
            indexName,
            vectors: writes.map(write => write.vector),
            metadata,
            ids: writes.map(write => write.id),
            deleteFilter: { category: 'a' },
          }),
        'DOC_VALIDATION_FAILED',
      )
    })

    it('replaces vectors by id and keeps the order of concurrent writes to the same ids', async () => {
      const rounds = [5, 6, 7, 8].map(seed => batch(seed, 6))
      await Promise.all(
        rounds.map(writes =>
          vector.upsert({
            indexName,
            vectors: writes.map(write => write.vector),
            metadata: writes.map(write => write.metadata),
            ids: writes.map(write => write.id),
          }),
        ),
      )
      const last = rounds[rounds.length - 1] ?? []
      const stored = new Map(await storedDocuments(target.engine, indexName))
      for (const write of last) {
        const document = stored.get(write.id)
        expect(document?.metadata).toEqual(write.metadata)
        expect(document?.vector_cosine).toEqual(write.vector.map(Math.fround))
      }
    })

    it('stores a date as ISO text and refuses metadata that JSON cannot hold', async () => {
      const random = seededRandom(61)
      await vector.upsert({
        indexName,
        ids: ['dated'],
        vectors: [randomVector(random, dimension)],
        metadata: [{ category: 'b', when: new Date(0), tags: ['x'] }],
      })
      const stored = new Map(await storedDocuments(target.engine, indexName))
      expect(stored.get('dated')?.metadata).toEqual({ category: 'b', when: '1970-01-01T00:00:00.000Z', tags: ['x'] })

      class Point {
        x = 1
      }
      for (const unreadable of [{ lookup: new Map([['a', 1]]) }, { nested: { at: new Point() } }, { count: 1n }]) {
        await refusedAndUnchanged(
          () =>
            vector.upsert({
              indexName,
              ids: ['unreadable'],
              vectors: [randomVector(random, dimension)],
              metadata: [unreadable],
            }),
          'DOC_VALIDATION_FAILED',
        )
      }
    })

    it('leaves a newer write by another store in place when it undoes a refused write', async () => {
      const random = seededRandom(67)
      const chunked = new NarsilVector({ id: 'chunked-undo', narsil: target.narsil, maxRequestBytes: 65_536 })
      const other = new NarsilVector({ id: 'other-writer', narsil: target.narsil })
      const theirs = { category: 'c', text: 'theirs' }
      const added = Array.from({ length: 200 }, (_, at) => ({
        id: `undo-${at}`,
        vector: randomVector(random, dimension),
        metadata: at === 199 ? { year: 'not a number' } : { category: 'b' },
      }))
      const theirVector = randomVector(random, dimension)
      let settled = false
      let otherWrite: Promise<unknown> | undefined
      let ourValueWhenOtherStarted: unknown
      let otherFinishedFirst = false
      const startOtherWriteAfterOurReplace = () => {
        if (otherWrite !== undefined) return
        otherWrite = target.engine
          .getMultiple(indexName, ['doc-0'])
          .then(found => {
            ourValueWhenOtherStarted = found.get('doc-0')?.metadata
            return other.upsert({ indexName, ids: ['doc-0'], vectors: [theirVector], metadata: [theirs] })
          })
          .then(() => {
            otherFinishedFirst = !settled
          })
      }
      target.engine.on('write', startOtherWriteAfterOurReplace)
      try {
        const refused = failureOf(() =>
          chunked.upsert({
            indexName,
            ids: ['doc-0', ...added.map(write => write.id)],
            vectors: [randomVector(random, dimension), ...added.map(write => write.vector)],
            metadata: [{ category: 'a', text: 'ours' }, ...added.map(write => write.metadata)],
          }),
        ).finally(() => {
          settled = true
        })
        expect(causeCode(await refused)).toBe('DOC_VALIDATION_FAILED')
        await otherWrite
      } finally {
        target.engine.off('write', startOtherWriteAfterOurReplace)
      }
      expect(ourValueWhenOtherStarted).toEqual({ category: 'a', text: 'ours' })
      expect(otherFinishedFirst).toBe(true)
      const stored = new Map(await storedDocuments(target.engine, indexName))
      expect(stored.get('doc-0')?.metadata).toEqual(theirs)
      expect(added.filter(write => stored.has(write.id))).toEqual([])
    })
  })

  describe('updates and deletes', () => {
    const indexName = 'edited'
    const oracle = new Map(corpus(53, 120, DIMENSION).map(record => [record.id, record]))

    beforeAll(async () => {
      await vector.createIndex({ indexName, dimension: DIMENSION, metadataSchema: { ...METADATA_SCHEMA } })
      const initial = [...oracle.values()]
      await vector.upsert({
        indexName,
        vectors: initial.map(record => record.vector),
        metadata: initial.map(record => record.metadata),
        ids: initial.map(record => record.id),
      })
    })

    it('answers every later query from exactly the updated and remaining vectors', async () => {
      const random = seededRandom(59)
      const replacement = { vector: randomVector(random, DIMENSION), metadata: { category: 'b', text: 'rewritten' } }
      await vector.updateVector({ indexName, id: 'doc-3', update: replacement })
      oracle.set('doc-3', { id: 'doc-3', ...replacement })

      const moved = { category: 'c', year: 2030, tags: ['x'], title: 'alpha', flag: true, nested: { level: 1 } }
      await vector.updateVector({ indexName, filter: { category: 'a' }, update: { metadata: moved } })
      for (const record of oracle.values()) {
        if (record.metadata.category === 'a') oracle.set(record.id, { ...record, metadata: moved })
      }

      await vector.updateVector({ indexName, id: 'never-written', update: { metadata: moved } })
      await vector.deleteVector({ indexName, id: 'doc-5' })
      await vector.deleteVectors({ indexName, ids: ['doc-6', 'doc-7', 'doc-6', 'never-written'] })
      await vector.deleteVectors({ indexName, filter: { year: { $lt: 2005 } } })
      for (const id of ['doc-5', 'doc-6', 'doc-7']) oracle.delete(id)
      for (const record of oracle.values()) {
        if (mongoMatches(record.metadata, { year: { $lt: 2005 } })) oracle.delete(record.id)
      }

      const remaining = [...oracle.values()]
      await expect(vector.describeIndex({ indexName })).resolves.toMatchObject({ count: remaining.length })
      for (const filter of [undefined, { category: 'c' }, { category: { $ne: 'c' } }] as const) {
        const query = randomVector(random, DIMENSION)
        const accepts = (metadata: Record<string, unknown>) => mongoMatches(metadata, filter ?? {})
        const expected = oracleRanking(remaining, query, 'cosine', accepts, remaining.length)
        const results = await vector.query({ indexName, queryVector: query, topK: remaining.length, filter })
        expect(results.map(result => result.id)).toEqual(expected.map(entry => entry.id))
        results.forEach((result, at) => {
          expect(result.score).toBeCloseTo(expected[at]?.score ?? Number.NaN, 4)
          expect(result.metadata).toEqual(oracle.get(result.id)?.metadata)
        })
      }
    })

    it('drops the index once, and a second drop changes nothing', async () => {
      await vector.deleteIndex({ indexName })
      await vector.deleteIndex({ indexName })
      expect(await vector.listIndexes()).not.toContain(indexName)
      expect(
        causeCode(await failureOf(() => vector.query({ indexName, queryVector: new Array(DIMENSION).fill(1) }))),
      ).toBe('INDEX_NOT_FOUND')
    })
  })
})

describe('NarsilVector on a server that accepts at most 64 KiB in a request body', () => {
  it('splits writes and deletes of long ids into requests that the server accepts', async () => {
    const target = await startServer({ workers: { enabled: false } }, { limits: { maxBodyBytes: 65_536 } })
    try {
      const store = new NarsilVector({ id: 'small-bodies', narsil: target.narsil, maxRequestBytes: 65_536 })
      await store.createIndex({ indexName: 'long-ids', dimension: 2 })
      const ids = Array.from(
        { length: 1_000 },
        (_, at) => `${'handbook/chapters/leave-policy/'.repeat(3)}${String(at).padStart(4, '0')}`,
      )
      await store.upsert({ indexName: 'long-ids', ids, vectors: ids.map((_, at) => [1, at + 1]) })
      expect(await storedDocuments(target.engine, 'long-ids')).toHaveLength(1_000)
      await store.deleteVectors({ indexName: 'long-ids', ids })
      expect(await storedDocuments(target.engine, 'long-ids')).toEqual([])
    } finally {
      await target.stop()
    }
  })
})

describe.each(TARGET_STARTERS)('NarsilVector across a restart of the %s', (_name, start) => {
  it('answers from the vectors that it wrote before the restart', async () => {
    const directory = temporaryDirectory()
    const records = corpus(41, 50, DIMENSION)
    const query = randomVector(seededRandom(43), DIMENSION)
    const expected = oracleRanking(records, query, 'cosine', metadata => metadata.category === 'b', 5)
    try {
      const first = await start({ durability: { directory: directory.path }, workers: { enabled: false } })
      try {
        const before = new NarsilVector({ id: 'before', narsil: first.narsil })
        await before.createIndex({ indexName: 'durable', dimension: DIMENSION, metadataIndexes: ['category'] })
        await before.upsert({
          indexName: 'durable',
          vectors: records.map(record => record.vector),
          metadata: records.map(record => record.metadata),
          ids: records.map(record => record.id),
        })
      } finally {
        await first.stop()
      }
      const second = await start({ durability: { directory: directory.path }, workers: { enabled: false } })
      try {
        const after = new NarsilVector({ id: 'after', narsil: second.narsil })
        await after.createIndex({ indexName: 'durable', dimension: DIMENSION, metadataIndexes: ['category'] })
        const results = await after.query({
          indexName: 'durable',
          queryVector: query,
          topK: 5,
          filter: { category: 'b' },
        })
        expect(results.map(result => result.id)).toEqual(expected.map(entry => entry.id))
      } finally {
        await second.stop()
      }
    } finally {
      directory.remove()
    }
  })
})
