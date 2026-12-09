import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Browser, chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 })

const PACKAGE_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const requireFromPackage = createRequire(join(PACKAGE_ROOT, 'package.json'))
const NEXT_BIN = requireFromPackage.resolve('next/dist/bin/next')
const LINKED_PACKAGES = ['next', 'react', 'react-dom']
const SUGGESTIONS_KEY = 'turbopack-bundle-suggestions-key-0123456789'
const QUERY_VECTOR = [0.9, 0.3, 0.1]
const PRODUCTS = [
  { id: 'trail-shoes', title: 'Trail running shoes', embedding: [1, 0.2, 0] },
  { id: 'road-shoes', title: 'Road running shoes', embedding: [0.2, 1, 0.1] },
  { id: 'tent', title: 'Two person camping tent', embedding: [0, 0.1, 1] },
  { id: 'jacket', title: 'Rain jacket', embedding: [0.7, 0.7, 0] },
  { id: 'lamp', title: 'Camping lamp', embedding: [-1, 0, 0.3] },
]
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
}

const PAGE_SOURCE = `'use client'

import { useEffect, useState } from 'react'

const PRODUCTS = ${JSON.stringify(PRODUCTS)}
const QUERY_VECTOR = ${JSON.stringify(QUERY_VECTOR)}

async function attempt(run) {
  try {
    return { value: await run() }
  } catch (error) {
    return { refusal: { code: String(error?.code), message: String(error?.message ?? error) } }
  }
}

async function productsIndex(createNarsil) {
  const narsil = await createNarsil()
  await narsil.createIndex('products', { schema: { title: 'string', embedding: 'vector[3]' } })
  for (const product of PRODUCTS) {
    await narsil.insert('products', { title: product.title, embedding: product.embedding }, product.id)
  }
  return narsil
}

async function runQueries() {
  const { createNarsil } = await import('@delali/narsil')
  const narsil = await productsIndex(createNarsil)
  const vector = await attempt(async () => {
    const answer = await narsil.query('products', {
      mode: 'vector',
      vector: { field: 'embedding', value: QUERY_VECTOR },
      limit: PRODUCTS.length,
    })
    return answer.hits.map(hit => hit.id)
  })
  const hybrid = await attempt(async () => {
    const answer = await narsil.query('products', {
      mode: 'hybrid',
      term: 'running',
      vector: { field: 'embedding', value: QUERY_VECTOR },
      limit: PRODUCTS.length,
    })
    return answer.hits.map(hit => hit.id)
  })
  const badOversample = await attempt(() =>
    narsil.query('products', {
      mode: 'hybrid',
      term: 'running',
      vector: { field: 'embedding', value: QUERY_VECTOR, oversample: 0 },
    }),
  )
  const suggestionsEngine = await attempt(async () => {
    const engine = await createNarsil({ querySuggestions: { key: ${JSON.stringify(SUGGESTIONS_KEY)} } })
    await engine.createIndex('notes', { schema: { title: 'string' } })
    await engine.insert('notes', { title: 'running notes' }, 'note')
    const found = await engine.query('notes', { term: 'running' })
    return found.hits.map(hit => hit.id)
  })
  return { vector, hybrid, badOversample, suggestionsEngine }
}

export default function Page() {
  const [outcome, setOutcome] = useState('')
  useEffect(() => {
    runQueries().then(
      result => setOutcome(JSON.stringify(result)),
      error => setOutcome(JSON.stringify({ pageError: String(error?.message ?? error) })),
    )
  }, [])
  return <pre id="outcome">{outcome}</pre>
}
`

const LAYOUT_SOURCE = `export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
`

const NEXT_CONFIG_SOURCE = `export default {
  output: 'export',
  turbopack: { root: '/' },
}
`

type Attempt<T> = { value: T } | { refusal: { code: string; message: string } }

interface PageOutcome {
  pageError?: string
  vector: Attempt<string[]>
  hybrid: Attempt<string[]>
  badOversample: Attempt<unknown>
  suggestionsEngine: Attempt<string[]>
}

function cosine(left: number[], right: number[]): number {
  let dot = 0
  let leftSquares = 0
  let rightSquares = 0
  for (const [at, value] of left.entries()) {
    const other = right[at] ?? 0
    dot += value * other
    leftSquares += value * value
    rightSquares += other * other
  }
  return dot / Math.sqrt(leftSquares * rightSquares)
}

function runNext(appDirectory: string, args: string[]): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [NEXT_BIN, ...args], {
      cwd: appDirectory,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', chunk => {
      output += chunk
    })
    child.stderr.on('data', chunk => {
      output += chunk
    })
    child.on('error', fail)
    child.on('close', code => {
      if (code === 0) done(output)
      else fail(new Error(`next ${args.join(' ')} exited with ${code}:\n${output}`))
    })
  })
}

async function writeApp(appDirectory: string): Promise<void> {
  await mkdir(join(appDirectory, 'app'), { recursive: true })
  await mkdir(join(appDirectory, 'node_modules', '@delali'), { recursive: true })
  await writeFile(join(appDirectory, 'package.json'), JSON.stringify({ name: 'turbopack-hybrid', private: true }))
  await writeFile(join(appDirectory, 'next.config.mjs'), NEXT_CONFIG_SOURCE)
  await writeFile(join(appDirectory, 'app', 'layout.js'), LAYOUT_SOURCE)
  await writeFile(join(appDirectory, 'app', 'page.js'), PAGE_SOURCE)
  await symlink(PACKAGE_ROOT, join(appDirectory, 'node_modules', '@delali', 'narsil'), 'dir')
  for (const name of LINKED_PACKAGES) {
    const target = dirname(requireFromPackage.resolve(`${name}/package.json`))
    await symlink(target, join(appDirectory, 'node_modules', name), 'dir')
  }
}

function serveDirectory(root: string): Promise<Server> {
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
    const relativePath = pathname.endsWith('/') ? `${pathname}index.html` : pathname
    const file = resolve(root, `.${relativePath}`)
    if (!file.startsWith(root + sep)) {
      response.writeHead(403).end()
      return
    }
    try {
      const body = await readFile(file)
      response.writeHead(200, { 'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream' })
      response.end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  return new Promise(done => server.listen(0, '127.0.0.1', () => done(server)))
}

describe('a Next.js page that Turbopack bundles', () => {
  let appDirectory = ''
  let server: Server | null = null
  let browser: Browser | null = null
  let outcome: PageOutcome | null = null

  beforeAll(async () => {
    appDirectory = await mkdtemp(join(tmpdir(), 'narsil-turbopack-'))
    await writeApp(appDirectory)
    await runNext(appDirectory, ['build', '--turbopack'])
    server = await serveDirectory(join(appDirectory, 'out'))
    const { port } = server.address() as AddressInfo
    browser = await chromium.launch()
    const page = await browser.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error') pageErrors.push(message.text())
    })
    await page.goto(`http://127.0.0.1:${port}/`)
    try {
      await page.waitForFunction(() => (document.getElementById('outcome')?.textContent ?? '') !== '', null, {
        timeout: 120_000,
      })
    } catch (error) {
      throw new Error(`the page wrote no outcome; its errors were: ${JSON.stringify(pageErrors)}`, { cause: error })
    }
    outcome = JSON.parse((await page.textContent('#outcome')) ?? '') as PageOutcome
  })

  afterAll(async () => {
    await browser?.close()
    await new Promise(done => (server === null ? done(null) : server.close(done)))
    if (appDirectory !== '') await rm(appDirectory, { recursive: true, force: true })
  })

  function pageOutcome(): PageOutcome {
    if (outcome === null || outcome.pageError !== undefined) {
      throw new Error(`the page failed: ${JSON.stringify(outcome)}`)
    }
    return outcome
  }

  function answerOf<T>(attempt: Attempt<T>): T {
    if ('refusal' in attempt) throw new Error(`the page refused: ${JSON.stringify(attempt.refusal)}`)
    return attempt.value
  }

  function byCosineToQuery(products: typeof PRODUCTS): string[] {
    return [...products]
      .sort((left, right) => cosine(right.embedding, QUERY_VECTOR) - cosine(left.embedding, QUERY_VECTOR))
      .map(product => product.id)
  }

  it('ranks a vector query by cosine similarity', () => {
    expect(answerOf(pageOutcome().vector)).toEqual(byCosineToQuery(PRODUCTS))
  })

  it('puts the product that matches both the term and the vector first in a hybrid query', () => {
    const hybrid = answerOf(pageOutcome().hybrid)
    const matching = PRODUCTS.filter(product => product.title.toLowerCase().split(' ').includes('running'))
    expect(hybrid[0]).toBe(byCosineToQuery(matching)[0])
    expect(new Set(hybrid)).toEqual(new Set(PRODUCTS.map(product => product.id)))
  })

  it('refuses a hybrid query whose oversample is below the minimum', () => {
    const attempt = pageOutcome().badOversample
    expect('refusal' in attempt ? attempt.refusal.code : 'answered').toBe('CONFIG_INVALID')
  })

  it('creates an engine with query suggestions turned on and searches it', () => {
    expect(answerOf(pageOutcome().suggestionsEngine)).toEqual(['note'])
  })
})
