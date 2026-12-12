import { expect, it } from 'vitest'
import { createNarsilClient } from '../../client'
import type { QueryParams } from '../../types/search'
import { recordingReranker } from '../rerank/oracle'
import { postJson, startTestServer } from './helpers'

it('keeps both documents across pages when two indexes give the same ID opposite ranks', async () => {
  const products = { id: '42', title: 'trail trail trail', v: [0, 1] }
  const articles = { id: '42', title: 'trail book', v: [1, 0] }
  const server = await startTestServer(undefined, {
    workers: { enabled: false },
    vectorSpaces: { products: { v: 'catalogue' }, articles: { v: 'catalogue' } },
  })
  try {
    const client = createNarsilClient({ url: server.base })
    for (const [index, document] of Object.entries({ products, articles })) {
      await server.engine.createIndex(index, { schema: { title: 'string', v: 'vector[2]' } })
      await server.engine.insert(index, document)
    }
    const searches = ['products', 'articles'].map(index => ({
      index,
      query: { term: 'trail', vector: { field: 'v', value: [1, 0] }, document: { include: ['title'] } },
    }))
    for (const strategy of ['linear', 'rrf'] as const) {
      const score = strategy === 'linear' ? 0.5 : 1 / 61 + 1 / 62
      const request = { mode: 'merged' as const, searches, merge: { limit: 1, hybrid: { strategy, depth: 2 } } }
      const page = await server.engine.multiQuery(request)
      expect(page.count).toBe(2)
      expect(page.countExact).toBe(true)
      expect(page.hits).toEqual([{ index: 'articles', id: '42', document: { title: articles.title }, score }])
      expect(page.cursor).toBeTruthy()
      const next = await client.multiQuery({ ...request, merge: { ...request.merge, searchAfter: page.cursor } })
      expect(next.hits).toEqual([{ index: 'products', id: '42', document: { title: products.title }, score }])
      expect(next.cursor).toBeUndefined()
    }
    const independent = await client.multiQuery({
      searches: [searches[0], { index: 'missing', query: {} }, searches[0]],
    })
    expect(independent.results).toMatchObject([
      { index: 'products', result: { count: 1, hits: [{ id: '42', document: { title: products.title } }] } },
      { index: 'missing', error: { code: 'INDEX_NOT_FOUND' } },
      { index: 'products', result: { count: 1, hits: [{ id: '42', document: { title: products.title } }] } },
    ])
  } finally {
    await server.stop()
  }
})

it('preserves the matching rules, scores and projected fields through the server and client', async () => {
  const overlap = recordingReranker()
  const server = await startTestServer({ rerankAdapters: { overlap } }, { workers: { enabled: false } })
  try {
    const client = createNarsilClient({ url: server.base })
    const index = 'catalogue'
    await server.engine.createIndex(index, {
      schema: { title: 'string:partial', body: 'string', price: 'number', type: 'enum', v: 'vector[2]' },
    })
    const documents = [
      { id: 'a', title: 'trail trail', body: 'blue', price: 50, type: 'book', v: [1, 0] },
      { id: 'b', title: 'trail map', body: 'lake', price: 20, type: 'map', v: [0, 1] },
      { id: 'c', title: 'blue', body: 'trail', price: 30, type: 'map', v: [0, 1] },
    ]
    expect((await server.engine.insertBatch(index, documents)).failed).toEqual([])
    const matching = [
      [{ term: 'xrail', prefixLength: 0, tolerance: 1 }, ['a', 'b', 'c']],
      [{ term: 'tra', prefix: true }, ['a', 'b', 'c']],
      [{ term: 'tra', prefix: true, exact: true }, []],
      [{ term: 'rail', partialWords: true }, ['a', 'b']],
      [{ term: 'trail map', termMatch: 'all' }, ['b']],
      [{ term: 'trail', filters: { fields: { price: { lt: 40 } } } }, ['b', 'c']],
      [
        {
          mode: 'vector',
          vector: { field: 'v', value: [1, 0], metric: 'cosine', similarity: 0.9, efSearch: 8, oversample: 2 },
        },
        ['a'],
      ],
    ] satisfies [QueryParams, string[]][]
    const query = {
      term: 'trail',
      fields: ['title'],
      boost: { title: 2 },
      bm25: { k1: 2, b: 1, fields: { title: { k1: 1, b: 0 } } },
      scoring: 'dfs',
      document: { include: ['price'], exclude: ['body'], vectors: false },
      includeScoreComponents: true,
      highlight: { fields: ['title'], preTag: '[', postTag: ']', maxSnippetLength: 20 },
    } satisfies QueryParams
    const sorted = {
      sort: [{ field: 'price', direction: 'asc', mode: 'max' }],
      limit: 1,
      includeScores: true,
      facets: {
        type: { limit: 1, sort: 'asc' },
        price: {
          ranges: [
            { from: 0, to: 40 },
            { from: 40, to: 60 },
          ],
        },
      },
      group: { fields: ['type'], maxPerGroup: 2, limit: 2 },
    } satisfies QueryParams
    const floor = { ...query, minScore: 0.3 }
    const pinned = { pinned: [{ docId: 'c', position: 0 }], offset: 1, limit: 1 }
    const hybrid = { hybrid: { strategy: 'rrf', depth: 2, k: 8, alpha: 0.25 } } satisfies QueryParams
    const rerank = { rerank: { adapter: 'overlap', fields: ['body'], query: 'lake', window: 2 } }
    const interfaces: Pick<typeof client, 'multiQuery'>[] = [server.engine, client]
    for (const api of interfaces) {
      for (const [params, ids] of matching) {
        const searches = [{ index, query: params }]
        const independent = await api.multiQuery({ searches })
        const item = independent.results[0]
        if ('error' in item) throw new Error(item.error.message)
        const merged = await api.multiQuery({ mode: 'merged', searches })
        for (const result of [item.result, merged]) {
          expect(result.hits.map(hit => hit.id).sort(), JSON.stringify(params)).toEqual(ids)
          expect(result.count).toBe(ids.length)
        }
      }
      const searches = [{ index, query }]
      const request = { mode: 'merged' as const, searches, merge: sorted }
      const start = performance.now()
      const page = await api.multiQuery(request)
      expect(page.elapsed).toBeGreaterThanOrEqual(0)
      expect(page.elapsed).toBeLessThanOrEqual(performance.now() - start + 1)
      expect(page.coverage).toEqual({
        totalPartitions: 1,
        queriedPartitions: 1,
        timedOutPartitions: 0,
        failedPartitions: 0,
      })
      expect(page.analysisStale).toBeUndefined()
      expect(page.countExact).toBe(true)
      expect(page.count).toBe(2)
      const idf = Math.log(1 + 0.5 / 3.5)
      const expected = {
        id: 'b',
        document: { price: 20 },
        score: expect.closeTo(2 * idf, 12),
        scoreComponents: {
          termFrequencies: { 'title:trail': 1 },
          fieldLengths: { title: 2 },
          idf: { trail: expect.closeTo(idf, 12) },
        },
        highlights: { title: { snippet: '[trail] map', positions: [{ start: 0, end: 5 }] } },
      }
      expect(page.hits).toEqual([{ index, ...expected }])
      expect(page.facets).toEqual({
        type: { values: { book: 1 }, count: 1, errorBound: 1 },
        price: { values: { '0-40': 1, '40-60': 1 }, count: 2, errorBound: 0 },
      })
      expect(page.groups?.map(g => [g.values, g.hits.map(h => [h.index, h.id, h.document])])).toEqual([
        [{ type: 'map' }, [[index, 'b', { price: 20 }]]],
        [{ type: 'book' }, [[index, 'a', { price: 50 }]]],
      ])
      expect(page.cursor).toBeTruthy()
      type KeysOfUnion<T> = T extends unknown ? keyof T : never
      type Matched = (typeof matching)[number][0]
      type Exercised =
        | KeysOfUnion<Matched>
        | keyof typeof floor
        | keyof typeof sorted
        | keyof typeof pinned
        | keyof typeof hybrid
        | keyof typeof rerank
      const continuation = { searchAfter: page.cursor } satisfies Record<Exclude<keyof QueryParams, Exercised>, unknown>
      const next = await api.multiQuery({ ...request, merge: { ...sorted, ...continuation } })
      expect(next.hits.map(h => h.id)).toEqual(['a'])
      expect(next.cursor).toBeUndefined()
      await expect(
        api.multiQuery({ ...request, searches: [{ index, query: floor }], merge: { ...sorted, ...continuation } }),
      ).rejects.toMatchObject({ code: 'SEARCH_INVALID_CURSOR' })
      const batch = await api.multiQuery({
        searches: [
          { index, query: { ...query, ...sorted } },
          { index, query: floor },
          { index, query: { ...query, ...pinned } },
          { index, query: { ...query, ...rerank } },
        ],
      })
      const [first, filtered, skipped, ordered] = batch.results.map(item => {
        if ('error' in item) throw new Error(item.error.message)
        return item.result
      })
      expect(first.hits).toEqual([expected])
      expect(first.facets).toEqual(page.facets)
      expect(first.cursor).toBeTruthy()
      const following = await api.multiQuery({
        searches: [{ index, query: { ...query, ...sorted, searchAfter: first.cursor } }],
      })
      expect(following.results).toMatchObject([{ result: { hits: [{ id: 'a' }] } }])
      expect(filtered.hits.map(h => h.id)).toEqual(['a'])
      expect(skipped.hits.map(h => h.id)).toEqual(['a'])
      expect(ordered.hits.map(h => h.id)).toEqual(['b', 'a'])
      const moved = await api.multiQuery({
        mode: 'merged',
        searches,
        merge: { ...pinned, pinned: pinned.pinned.map(p => ({ ...p, index })) },
      })
      expect(moved.hits.map(h => h.id)).toEqual(['a'])
      const orderedPage = await api.multiQuery({ mode: 'merged', searches, merge: rerank })
      expect(orderedPage.hits.map(h => h.id)).toEqual(['b', 'a'])
      expect(
        (await api.multiQuery({ mode: 'merged', searches: [{ index, query: floor }] })).hits.map(h => h.id),
      ).toEqual(['a'])
      const mixed = { term: 'trail', vector: { field: 'v', value: [1, 0] } }
      const fused = await api.multiQuery({ mode: 'merged', searches: [{ index, query: mixed }], merge: hybrid })
      const separate = await api.multiQuery({ searches: [{ index, query: { ...mixed, ...hybrid } }] })
      expect(fused.hits[0]).toMatchObject({ id: 'a', score: expect.closeTo(2 / 9, 12) })
      expect(separate.results).toMatchObject([
        { result: { hits: [{ id: 'a', score: expect.closeTo(2 / 9, 12) }, expect.anything()] } },
      ])
    }
  } finally {
    await server.stop()
  }
})

it('refuses the whole request before disclosing whether a restricted index exists', async () => {
  const server = await startTestServer({
    onRequest: ({ path }) => {
      if (path === '/indexes/private/search') return { status: 403, code: 'FORBIDDEN', message: 'Access denied' }
    },
  })
  try {
    await server.engine.createIndex('public', { schema: { title: 'string' } })
    await server.engine.insert('public', { id: '42', title: 'trail' })
    const searches = ['public', 'private'].map(index => ({ index, query: { term: 'trail' } }))
    const missing = await postJson(server.base, '/multi-search', { searches })
    expect(missing).toEqual({ status: 403, body: { error: { code: 'FORBIDDEN', message: 'Access denied' } } })
    await server.engine.createIndex('private', { schema: { title: 'string' } })
    await server.engine.insert('private', { id: '42', title: 'trail report' })
    expect(await postJson(server.base, '/multi-search', { mode: 'merged', searches })).toEqual(missing)
  } finally {
    await server.stop()
  }
})
