import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type AnyDocument, createNarsil, type Narsil, type NarsilConfig } from '@delali/narsil'
import { createNarsilClient, type NarsilClient } from '@delali/narsil/client'
import { createServer, type ServerOptions } from '@delali/narsil/server'

export type Metric = 'cosine' | 'euclidean' | 'dotproduct'

export interface Target {
  readonly name: 'embedded engine' | 'server through the client'
  readonly narsil: Narsil | NarsilClient
  readonly engine: Narsil
  stop(): Promise<void>
}

export async function startEmbedded(config?: NarsilConfig): Promise<Target> {
  const engine = await createNarsil(config)
  return { name: 'embedded engine', narsil: engine, engine, stop: () => engine.shutdown() }
}

export async function startServer(config?: NarsilConfig, options?: ServerOptions): Promise<Target> {
  const engine = await createNarsil(config)
  const server = createServer(engine, { ...options, host: '127.0.0.1', port: 0 })
  await server.listen()
  const client = createNarsilClient({ url: `http://127.0.0.1:${server.listeningPort}` })
  return { name: 'server through the client', narsil: client, engine, stop: () => server.shutdown() }
}

export const TARGET_STARTERS = [
  ['embedded engine', startEmbedded],
  ['server through the client', startServer],
] as const

export function temporaryDirectory(): { path: string; remove(): void } {
  const path = mkdtempSync(join(tmpdir(), 'narsil-vector-store-'))
  return { path, remove: () => rmSync(path, { recursive: true, force: true }) }
}

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = state
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

export function randomVector(random: () => number, dimension: number): number[] {
  return Array.from({ length: dimension }, () => random() * 2 - 1)
}

export function oracleScore(metric: Metric, left: readonly number[], right: readonly number[]): number {
  const a = left.map(Math.fround)
  const b = right.map(Math.fround)
  let dot = 0
  let normA = 0
  let normB = 0
  let squared = 0
  for (let at = 0; at < a.length; at++) {
    const x = a[at] ?? 0
    const y = b[at] ?? 0
    dot += x * y
    normA += x * x
    normB += y * y
    squared += (x - y) * (x - y)
  }
  if (metric === 'dotproduct') return dot
  if (metric === 'euclidean') return 1 / (1 + Math.sqrt(squared))
  return normA === 0 || normB === 0 ? 0 : dot / Math.sqrt(normA * normB)
}

export interface OracleRecord {
  readonly id: string
  readonly vector: number[]
  readonly metadata: Record<string, unknown>
}

export function oracleRanking(
  records: readonly OracleRecord[],
  query: readonly number[],
  metric: Metric,
  accepts: (metadata: Record<string, unknown>) => boolean,
  limit: number,
): Array<{ id: string; score: number }> {
  return records
    .filter(record => accepts(record.metadata))
    .map(record => ({ id: record.id, score: oracleScore(metric, record.vector, query) }))
    .sort((left, right) => right.score - left.score || (left.id < right.id ? -1 : 1))
    .slice(0, limit)
}

export async function storedDocuments(engine: Narsil, indexName: string): Promise<Array<[string, AnyDocument]>> {
  const documents: Array<[string, AnyDocument]> = []
  let cursor: string | undefined
  do {
    const page = await engine.listDocuments(indexName, {
      limit: 1000,
      document: { vectors: true },
      ...(cursor === undefined ? {} : { cursor }),
    })
    for (const entry of page.documents) {
      const document: AnyDocument = {}
      for (const [key, value] of Object.entries(entry.document)) {
        document[key] = value instanceof Float32Array ? Array.from(value) : value
      }
      documents.push([entry.id, document])
    }
    cursor = page.cursor ?? undefined
  } while (cursor !== undefined)
  return documents
}

export async function failureOf(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action()
  } catch (error) {
    return error
  }
  throw new Error('The call succeeded, while the test expected a refusal')
}
