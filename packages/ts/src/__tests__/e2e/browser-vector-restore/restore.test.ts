import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Browser, type BrowserType, chromium, firefox, webkit } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ErrorCodes } from '../../../errors'
import { createNarsil } from '../../../index'

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 })

const SERVED_DIRECTORIES: ReadonlyArray<[string, string]> = [
  ['/dist/', fileURLToPath(new URL('../../../../dist/', import.meta.url))],
  ['/msgpack/', fileURLToPath(new URL('../../../../node_modules/@msgpack/msgpack/dist.esm/', import.meta.url))],
]
const DIMENSION = 32
const DOCUMENTS = 3_000
const PROBED_DOCUMENTS = 25
const INDEXES_IN_ONE_PAGE = 16
const LONGEST_DOCUMENT_ID = 512
const BROWSER_DOCUMENT_ID_BYTES = 67_108_864
const OVERSIZED_DOCUMENTS = Math.floor(BROWSER_DOCUMENT_ID_BYTES / LONGEST_DOCUMENT_ID) + 1
const OVERSIZED_BATCH = 10_000
const BROWSER_VECTOR_CAP = 1_048_576
const DEFAULT_M = 16
const WIDEST_M = 512
const STORE_BYTES_PER_VECTOR = 8 + 1 + 1 + 1 + 4 + 4 + 1 + 4 + 4 + 8 + 8
const WORDS = ['tent', 'river', 'olive', 'lamp', 'stone', 'cedar', 'harbour', 'meadow']
const PROBED_WORD = 'harbour'
const CONTENT_TYPES: Record<string, string> = {
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
}

const PAGE_SCRIPT = `
import { createNarsil } from '/dist/index.browser.mjs'

async function fetchBytes(name) {
  const response = await fetch('/snapshots/' + name)
  return new Uint8Array(await response.arrayBuffer())
}

async function nearestTo(narsil, indexName, probe) {
  const answer = await narsil.query(indexName, {
    mode: 'vector',
    vector: { field: 'embedding', value: probe.embedding },
    limit: 1,
  })
  return answer.hits[0]?.id ?? null
}

globalThis.restoreInPage = async plan => {
  const narsil = await createNarsil()
  const restoredNames = []
  for (const [at, name] of plan.snapshots.entries()) {
    const indexName = 'restored-' + at
    await narsil.restore(indexName, await fetchBytes(name))
    restoredNames.push(indexName)
  }
  const nearest = []
  for (const indexName of restoredNames) {
    for (const probe of plan.probes) nearest.push({ wanted: probe.id, found: await nearestTo(narsil, indexName, probe) })
  }
  const first = restoredNames[0]
  const keyword = await narsil.query(first, { term: plan.word, limit: 10000 })
  let refusal = null
  let afterRefusal = null
  if (plan.oversized !== null) {
    try {
      await narsil.restore('oversized', await fetchBytes(plan.oversized))
    } catch (err) {
      refusal = { code: String(err?.code) }
    }
    afterRefusal = await nearestTo(narsil, first, plan.probes[0])
  }
  const capacity = []
  for (const name of plan.capacityChecks) {
    try {
      await narsil.restore(name, await fetchBytes(name))
      capacity.push({ name, restored: await narsil.countDocuments(name), code: null })
    } catch (err) {
      capacity.push({ name, restored: null, code: String(err?.code) })
    }
  }
  return {
    isolated: globalThis.crossOriginIsolated === true,
    restored: await narsil.countDocuments(first),
    nearest,
    keywordIds: keyword.hits.map(hit => hit.id).sort(),
    refusal,
    afterRefusal,
    capacity,
  }
}
`

const PAGE = [
  '<!doctype html><title>restore</title>',
  '<script type="importmap">{"imports":{"@msgpack/msgpack":"/msgpack/index.mjs"}}</script>',
  '<script type="module" src="/restore-page.mjs"></script>',
].join('')

type Catalogued = {
  id: string
  title: string
  embedding: number[]
}

interface Probe {
  id: string
  embedding: number[]
}

interface PageReport {
  isolated: boolean
  restored: number
  nearest: Array<{ wanted: string; found: string | null }>
  keywordIds: string[]
  refusal: { code: string } | null
  afterRefusal: string | null
  capacity: Array<{ name: string; restored: number | null; code: string | null }>
}

interface PagePlan {
  snapshots: string[]
  probes: Probe[]
  word: string
  oversized: string | null
  capacityChecks: string[]
}

interface RestoringPage {
  restoreInPage(plan: PagePlan): Promise<PageReport>
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 4_294_967_296 - 0.5
  }
}

function catalogue(): Catalogued[] {
  const random = seededRandom(20_261_209)
  return Array.from({ length: DOCUMENTS }, (_, i) => ({
    id: `item-${String(i).padStart(5, '0')}`,
    title: `${WORDS[i % WORDS.length]} ${WORDS[(i * 5 + 3) % WORDS.length]} ${i}`,
    embedding: Array.from({ length: DIMENSION }, random),
  }))
}

async function bytesOf(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let length = 0
  const reader = stream.getReader()
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    chunks.push(read.value)
    length += read.value.length
  }
  const bytes = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.length
  }
  return bytes
}

function browserFieldReservedBytes(vectors: number, m: number): number {
  const storeBytes = (vectors + 1) * STORE_BYTES_PER_VECTOR + (Math.floor(vectors / 1024) + 1) * 4
  const graphBytesPerVector = 1 + (2 * m + 2) * 4 + 4 + (m + 2) * 4 + 4 + 1 + 4 + 1
  return storeBytes + vectors * graphBytesPerVector
}

function browserVectorCap(m: number): number {
  const budget = browserFieldReservedBytes(BROWSER_VECTOR_CAP, DEFAULT_M)
  let fits = 0
  let tooMany = BROWSER_VECTOR_CAP + 1
  while (tooMany - fits > 1) {
    const middle = Math.floor((fits + tooMany) / 2)
    if (browserFieldReservedBytes(middle, m) <= budget) fits = middle
    else tooMany = middle
  }
  return fits
}

async function catalogueSnapshot(documents: Catalogued[], m = DEFAULT_M): Promise<Uint8Array> {
  const narsil = await createNarsil({ workers: { enabled: false } })
  try {
    await narsil.createIndex('catalogue', {
      schema: { title: 'string', embedding: `vector[${DIMENSION}]` },
      vectorPromotion: { hnswConfig: { m } },
    })
    await narsil.insertBatch('catalogue', documents)
    await narsil.optimizeVectors('catalogue')
    return await bytesOf(await narsil.snapshot('catalogue'))
  } finally {
    await narsil.shutdown()
  }
}

async function oversizedSnapshot(): Promise<Uint8Array> {
  const narsil = await createNarsil({ workers: { enabled: false } })
  try {
    await narsil.createIndex('oversized', {
      schema: { embedding: 'vector[2]' },
      vectorPromotion: { threshold: OVERSIZED_DOCUMENTS + 1 },
    })
    const random = seededRandom(7)
    for (let start = 0; start < OVERSIZED_DOCUMENTS; start += OVERSIZED_BATCH) {
      const end = Math.min(OVERSIZED_DOCUMENTS, start + OVERSIZED_BATCH)
      const batch: Array<{ id: string; embedding: number[] }> = []
      for (let i = start; i < end; i++) {
        batch.push({ id: String(i).padStart(LONGEST_DOCUMENT_ID, '0'), embedding: [random(), random()] })
      }
      await narsil.insertBatch('oversized', batch)
    }
    return await bytesOf(await narsil.snapshot('oversized'))
  } finally {
    await narsil.shutdown()
  }
}

async function wideGraphSnapshot(vectors: number): Promise<Uint8Array> {
  const narsil = await createNarsil({ workers: { enabled: false } })
  try {
    await narsil.createIndex('wide', {
      schema: { embedding: 'vector[2]' },
      vectorPromotion: { threshold: vectors + 1, hnswConfig: { m: WIDEST_M } },
    })
    const random = seededRandom(11)
    for (let start = 0; start < vectors; start += OVERSIZED_BATCH) {
      const end = Math.min(vectors, start + OVERSIZED_BATCH)
      const batch: Array<{ id: string; embedding: number[] }> = []
      for (let i = start; i < end; i++) batch.push({ id: `wide-${i}`, embedding: [random(), random()] })
      await narsil.insertBatch('wide', batch)
    }
    return await bytesOf(await narsil.snapshot('wide'))
  } finally {
    await narsil.shutdown()
  }
}

async function respond(
  request: IncomingMessage,
  response: ServerResponse,
  snapshots: ReadonlyMap<string, Uint8Array>,
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost')
  if (url.searchParams.get('isolated') === '1') {
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
  }
  if (url.pathname === '/') {
    response.setHeader('Content-Type', 'text/html')
    response.end(PAGE)
    return
  }
  if (url.pathname === '/restore-page.mjs') {
    response.setHeader('Content-Type', 'text/javascript')
    response.end(PAGE_SCRIPT)
    return
  }
  const snapshot = url.pathname.startsWith('/snapshots/') ? snapshots.get(url.pathname.slice(11)) : undefined
  if (snapshot !== undefined) {
    response.setHeader('Content-Type', 'application/octet-stream')
    response.end(snapshot)
    return
  }
  const served = SERVED_DIRECTORIES.find(([prefix]) => url.pathname.startsWith(prefix))
  const root = served === undefined ? null : served[1].endsWith(sep) ? served[1] : `${served[1]}${sep}`
  const path = served === undefined ? null : resolve(served[1], `.${url.pathname.slice(served[0].length - 1)}`)
  if (root === null || path === null || !path.startsWith(root)) {
    response.statusCode = 404
    response.end()
    return
  }
  const body = await readFile(path)
  response.setHeader('Content-Type', CONTENT_TYPES[extname(path)] ?? 'application/octet-stream')
  response.end(body)
}

function startServer(snapshots: ReadonlyMap<string, Uint8Array>): Promise<Server> {
  const server = createServer((request, response) => {
    respond(request, response, snapshots).catch(() => {
      response.statusCode = 404
      response.end()
    })
  })
  return new Promise(done => server.listen(0, '127.0.0.1', () => done(server)))
}

function restoreThroughPage(plan: PagePlan): Promise<PageReport> {
  return (globalThis as unknown as RestoringPage).restoreInPage(plan)
}

const BROWSERS: Array<[string, BrowserType]> = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
]

describe('a vector index snapshot restored in a browser page', () => {
  const documents = catalogue()
  const probes: Probe[] = Array.from({ length: PROBED_DOCUMENTS }, (_, i) => {
    const document = documents[Math.floor((i * DOCUMENTS) / PROBED_DOCUMENTS)]
    return { id: document.id, embedding: document.embedding }
  })
  const expectedKeywordIds = documents
    .filter(document => document.title.split(' ').includes(PROBED_WORD))
    .map(document => document.id)
    .sort()
  const wideCap = browserVectorCap(WIDEST_M)
  const snapshots = new Map<string, Uint8Array>()
  const browsers = new Map<string, Browser>()
  let server: Server | null = null
  let origin = ''

  beforeAll(async () => {
    snapshots.set('catalogue', await catalogueSnapshot(documents))
    snapshots.set('oversized', await oversizedSnapshot())
    snapshots.set('wide-catalogue', await catalogueSnapshot(documents, WIDEST_M))
    snapshots.set('wide-at-capacity', await wideGraphSnapshot(wideCap))
    snapshots.set('wide-over-capacity', await wideGraphSnapshot(wideCap + 1))
    server = await startServer(snapshots)
    origin = `http://localhost:${(server.address() as AddressInfo).port}`
    for (const [name, type] of BROWSERS) browsers.set(name, await type.launch())
  })

  afterAll(async () => {
    for (const browser of browsers.values()) await browser.close()
    const running = server
    if (running !== null) await new Promise(done => running.close(done))
  })

  async function runPlan(browserName: string, isolated: boolean, plan: PagePlan): Promise<PageReport> {
    const browser = browsers.get(browserName)
    if (browser === undefined) throw new Error(`${browserName} did not launch`)
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      await page.goto(`${origin}/${isolated ? '?isolated=1' : ''}`)
      return await page.evaluate(restoreThroughPage, plan)
    } finally {
      await context.close()
    }
  }

  describe.each(BROWSERS.map(([name]) => name))('in %s', browserName => {
    it.each([false, true])('restores the index and finds every probed vector with isolation %s', async isolated => {
      const report = await runPlan(browserName, isolated, {
        snapshots: ['catalogue'],
        probes,
        word: PROBED_WORD,
        oversized: null,
        capacityChecks: [],
      })
      expect(report.isolated).toBe(isolated)
      expect(report.restored).toBe(DOCUMENTS)
      expect(report.nearest).toEqual(probes.map(probe => ({ wanted: probe.id, found: probe.id })))
      expect(report.keywordIds).toEqual(expectedKeywordIds)
    })

    it.each([
      false,
      true,
    ])(`restores ${INDEXES_IN_ONE_PAGE} vector indexes into one page and searches each with isolation %s`, async isolated => {
      const probed = probes.slice(0, 2)
      const report = await runPlan(browserName, isolated, {
        snapshots: Array.from({ length: INDEXES_IN_ONE_PAGE }, () => 'catalogue'),
        probes: probed,
        word: PROBED_WORD,
        oversized: null,
        capacityChecks: [],
      })
      const expected = probed.map(probe => ({ wanted: probe.id, found: probe.id }))
      expect(report.nearest).toEqual(Array.from({ length: INDEXES_IN_ONE_PAGE }, () => expected).flat())
    })

    it('refuses an index whose document IDs pass the browser limit with a typed error and keeps serving', async () => {
      const report = await runPlan(browserName, false, {
        snapshots: ['catalogue'],
        probes: probes.slice(0, 1),
        word: PROBED_WORD,
        oversized: 'oversized',
        capacityChecks: [],
      })
      expect(report.refusal).toEqual({ code: ErrorCodes.PARTITION_CAPACITY_EXCEEDED })
      expect(report.afterRefusal).toBe(probes[0].id)
    })

    it.each([
      false,
      true,
    ])(`restores ${INDEXES_IN_ONE_PAGE} indexes with m ${WIDEST_M} and refuses one vector past the cap with isolation %s`, async isolated => {
      const probed = probes.slice(0, 2)
      const report = await runPlan(browserName, isolated, {
        snapshots: Array.from({ length: INDEXES_IN_ONE_PAGE }, () => 'wide-catalogue'),
        probes: probed,
        word: PROBED_WORD,
        oversized: null,
        capacityChecks: ['wide-at-capacity', 'wide-over-capacity'],
      })
      const expected = probed.map(probe => ({ wanted: probe.id, found: probe.id }))
      expect(report.isolated).toBe(isolated)
      expect(report.nearest).toEqual(Array.from({ length: INDEXES_IN_ONE_PAGE }, () => expected).flat())
      expect(report.capacity).toEqual([
        { name: 'wide-at-capacity', restored: wideCap, code: null },
        { name: 'wide-over-capacity', restored: null, code: ErrorCodes.PARTITION_CAPACITY_EXCEEDED },
      ])
    })
  })
})
