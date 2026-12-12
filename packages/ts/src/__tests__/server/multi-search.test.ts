import { expect, it } from 'vitest'
import { createNarsilClient } from '../../client'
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
