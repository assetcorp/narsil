import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ErrorCodes } from '../../errors'
import { createNarsil, type Narsil } from '../../narsil'
import type { EmbeddingAdapter } from '../../types/adapters'
import type { IndexConfig } from '../../types/schema'

const engines: Narsil[] = []
let directory: string | undefined

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.shutdown()
  if (directory) await rm(directory, { recursive: true, force: true })
  directory = undefined
})

async function open(options: Parameters<typeof createNarsil>[0] = {}) {
  const engine = await createNarsil({ workers: { enabled: false }, ...options })
  engines.push(engine)
  return engine
}

function config(dimensions?: number): IndexConfig {
  return {
    schema: { title: 'string', embedding: `vector[${dimensions ?? 4}]` },
    embedding: { adapter: 'coordinates', dimensions, fields: { embedding: ['title'] } },
  }
}

function coordinates(text: string) {
  return Float32Array.from(text.split(',').map(Number))
}

function model(dimensions = 4) {
  const queries: string[] = []
  const adapter: EmbeddingAdapter = {
    dimensions,
    minDimensions: 2,
    async embed(text, purpose) {
      if (purpose === 'query') queries.push(text)
      return coordinates(text)
    },
    async embedBatch(texts) {
      return texts.map(coordinates)
    },
  }
  return { queries, adapter }
}

const diagonal = [Math.fround(0.6), Math.fround(0.8)]
const query = { vector: { field: 'embedding', text: '3,4,0,12' } }

async function stored(engine: Narsil, index: string, id: string) {
  const vector = (await engine.get(index, id, { document: { vectors: true } }))?.embedding
  if (!(vector instanceof Float32Array || Array.isArray(vector))) throw new Error('Missing vector')
  return Array.from(vector)
}

it('checks every mapped field and refuses a replacement that would strand one index', async () => {
  const { adapter, queries } = model()
  const engine = await open({ embeddingAdapters: { coordinates: adapter } })
  const mismatch = { code: ErrorCodes.EMBEDDING_DIMENSION_MISMATCH }
  const invalid = { code: ErrorCodes.EMBEDDING_CONFIG_INVALID }
  for (const minDimensions of [0, 1.5, 5, NaN]) {
    expect(() => engine.registerEmbeddingAdapter('coordinates', { ...adapter, minDimensions })).toThrowError(
      expect.objectContaining(invalid),
    )
  }
  for (const dimensions of [0, -1, 2.5, NaN]) {
    await expect(
      engine.createIndex('bad', {
        ...config(2),
        embedding: { ...config(2).embedding, fields: { embedding: 'title' }, dimensions },
      }),
    ).rejects.toMatchObject(invalid)
  }
  for (const dimensions of [1, 5])
    await expect(engine.createIndex('bad', config(dimensions))).rejects.toMatchObject(mismatch)
  await expect(
    engine.createIndex('bad', {
      schema: { ...config(2).schema, other: 'vector[4]' },
      embedding: { adapter: 'coordinates', fields: { embedding: 'title', other: 'title' }, dimensions: 2 },
    }),
  ).rejects.toMatchObject(mismatch)

  await engine.createIndex('long', config(4))
  await engine.createIndex('short', config(2))
  expect(() => engine.registerEmbeddingAdapter('coordinates', { ...adapter, minDimensions: undefined })).toThrowError(
    expect.objectContaining(mismatch),
  )
  await engine.query('long', query)
  await engine.query('short', query)
  expect(queries).toEqual(['3,4,0,12', '3,4,0,12'])
  await engine.createIndex('implicit', config())
  await engine.dropIndex('short')
  const replacement = model(5)
  expect(() => engine.registerEmbeddingAdapter('coordinates', replacement.adapter)).toThrowError(
    expect.objectContaining({ ...mismatch, details: expect.objectContaining({ indexName: 'implicit' }) }),
  )
  await engine.dropIndex('implicit')
  engine.registerEmbeddingAdapter('coordinates', replacement.adapter)
  await engine.query('long', { vector: { field: 'embedding', text: '3,4,0,0,12' } })
  expect(replacement.queries).toEqual(['3,4,0,0,12'])
})

it('validates the full response, isolates failed documents, and leaves supplied vectors untouched', async () => {
  const { adapter } = model()
  const engine = await open({ embeddingAdapters: { coordinates: adapter } })
  await engine.createIndex('short', config(2))
  const batch = await engine.insertBatch('short', [
    { id: 'zero', title: '0,0,1,2' },
    { id: 'bad-tail', title: '3,4,0,Infinity' },
    { id: 'wrong-size', title: '3,4' },
    { id: 'valid', title: '3,4,0,12' },
    { id: 'supplied', embedding: [3, 4] },
    { id: 'tiny', title: '1e-45,0,0,0' },
  ])
  expect(batch.failed.map(({ docId, error }) => [docId, error.code])).toEqual([
    ['zero', ErrorCodes.EMBEDDING_FAILED],
    ['bad-tail', ErrorCodes.EMBEDDING_FAILED],
    ['wrong-size', ErrorCodes.EMBEDDING_DIMENSION_MISMATCH],
  ])
  expect(await engine.countDocuments('short')).toBe(3)
  expect(await stored(engine, 'short', 'valid')).toEqual(diagonal)
  expect(await stored(engine, 'short', 'supplied')).toEqual([3, 4])
  expect(await stored(engine, 'short', 'tiny')).toEqual([1, 0])
  for (const [text, code] of [
    ['0,0,1,2', ErrorCodes.EMBEDDING_FAILED],
    ['3,4,0,NaN', ErrorCodes.EMBEDDING_FAILED],
    ['3,4', ErrorCodes.EMBEDDING_DIMENSION_MISMATCH],
  ] as const) {
    await expect(engine.insert('short', { title: text })).rejects.toMatchObject({ code })
    await expect(engine.query('short', { vector: { field: 'embedding', text } })).rejects.toMatchObject({ code })
  }
})

it('keeps supplied vectors when the adapter returns too few results', async () => {
  const { adapter } = model()
  const engine = await open({ embeddingAdapters: { coordinates: { ...adapter, embedBatch: async () => [] } } })
  await engine.createIndex('short', config(2))
  const batch = await engine.insertBatch('short', [
    { id: 'missing' },
    { id: 'supplied', embedding: [3, 4] },
    { id: 'text', title: '3,4,0,12' },
  ])
  expect(batch.succeeded).toEqual(['supplied'])
  expect(batch.failed.map(({ docId, error }) => [docId, error.code])).toEqual([
    ['missing', ErrorCodes.EMBEDDING_NO_SOURCE],
    ['text', ErrorCodes.EMBEDDING_FAILED],
  ])
  expect(await stored(engine, 'short', 'supplied')).toEqual([3, 4])
})

it('uses the same model response when a restore changes the length during a query', async () => {
  const source = await open({ embeddingAdapters: { coordinates: model().adapter } })
  await source.createIndex('items', config(4))
  await source.insert('items', { title: '3,4,0,0' }, 'near')
  await source.insert('items', { title: '0,1,0,12' }, 'far')
  const archive = new Uint8Array(await new Response(await source.snapshot('items')).arrayBuffer())
  const engine = await open()
  let calls = 0
  engine.registerEmbeddingAdapter('coordinates', {
    dimensions: 4,
    minDimensions: 2,
    async embed(text, purpose) {
      if (purpose === 'query' && ++calls === 1) await engine.restore('items', archive)
      if (text === 'missing') throw new Error('No coordinates')
      return coordinates(text)
    },
  })
  await engine.createIndex('items', config(2))
  const batch = await engine.insertBatch('items', [
    { id: 'bad', title: 'missing' },
    { id: 'old', title: '3,4,0,0' },
  ])
  expect(batch.succeeded).toEqual(['old'])
  expect(batch.failed).toMatchObject([{ docId: 'bad', error: { code: ErrorCodes.EMBEDDING_FAILED } }])
  expect((await engine.query('items', query)).hits[0].id).toBe('far')
  expect(calls).toBe(1)
})

it('shares the full query only within a request across worker copies of different lengths', async () => {
  const { adapter, queries } = model()
  const engine = await open({
    embeddingAdapters: { coordinates: adapter },
    workers: { enabled: true, count: 2, promotionThreshold: 1 },
  })
  const searches = []
  for (const index of ['short', 'long']) {
    await engine.createIndex(index, config(index === 'short' ? 2 : undefined))
    await engine.insert(index, { title: '3,4,0,0' }, 'near')
    await engine.insert(index, { title: '0,1,0,12' }, 'far')
    searches.push({ index, query })
  }
  expect(await stored(engine, 'long', 'near')).toEqual([3, 4, 0, 0])
  await expect
    .poll(async () => (await engine.getMemoryStats()).workerCopies.filter(copy => copy.scaledOut).length)
    .toBe(2)
  const independent = await engine.multiQuery({ searches })
  expect(independent.results).toMatchObject([
    { result: { hits: [{ id: 'near' }, { id: 'far' }] } },
    { result: { hits: [{ id: 'far' }, { id: 'near' }] } },
  ])
  expect(queries).toEqual(['3,4,0,12'])
  const merged = await engine.multiQuery({ mode: 'merged', searches, merge: { ranking: 'rank', limit: 2 } })
  expect(merged.hits.map(hit => [hit.index, hit.id])).toEqual([
    ['long', 'far'],
    ['short', 'near'],
  ])
  expect(queries).toEqual(['3,4,0,12', '3,4,0,12'])
})

it('keeps an explicit full length through a restart and a shorter length through a snapshot', async () => {
  directory = await mkdtemp(join(tmpdir(), 'narsil-lengths-'))
  const durability = { directory }
  const source = await open({ durability, embeddingAdapters: { coordinates: model().adapter } })
  await source.createIndex('long', config(4))
  await source.createIndex('short', config(2))
  await source.insert('short', { title: '3,4,0,12' }, 'old')
  const archive = new Uint8Array(await new Response(await source.snapshot('short')).arrayBuffer())
  await source.shutdown()
  engines.pop()
  const recovered = await open({ durability })
  recovered.registerEmbeddingAdapter('coordinates', model(5).adapter)
  await recovered.insert('long', { title: '3,4,0,0,12' }, 'new')
  expect(await stored(recovered, 'long', 'new')).toEqual([...diagonal, 0, 0])
  expect(await stored(recovered, 'short', 'old')).toEqual(diagonal)
  const restored = await open({ embeddingAdapters: { coordinates: model(5).adapter } })
  const incompatible = await open({ embeddingAdapters: { coordinates: { ...model().adapter, minDimensions: 3 } } })
  await expect(incompatible.restore('short', archive)).rejects.toMatchObject({
    code: ErrorCodes.EMBEDDING_DIMENSION_MISMATCH,
  })
  await restored.restore('short', archive)
  await restored.insert('short', { title: '4,3,0,0,12' }, 'new')
  expect(await stored(restored, 'short', 'new')).toEqual([...diagonal].reverse())
  const exported = await restored.exportDocuments('short')
  const imported = await restored.importDocumentExport('copy', exported)
  expect(imported.imported).toBe(2)
  await restored.update('copy', 'new', { title: '3,4,0,0,12' })
  expect(await stored(restored, 'copy', 'new')).toEqual(diagonal)
  expect((await restored.query('short', { vector: { field: 'embedding', text: '3,4,0,0,9' } })).hits[0].id).toBe('old')
})
