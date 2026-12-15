import { expect, it } from 'vitest'
import { createNarsilClient } from '../../client'
import { ErrorCodes } from '../../errors'
import { postJson, startTestServer } from './helpers'

it('accepts a prefix over HTTP and rejects malformed lengths before the first write', async () => {
  const adapter = {
    dimensions: 3,
    minDimensions: 2,
    async embed(input: string) {
      return Float32Array.from(input.split(',').map(Number))
    },
  }
  const server = await startTestServer(
    { embeddingAdapters: { coordinates: adapter } },
    { workers: { count: 2, promotionThreshold: 1 } },
  )
  try {
    const client = createNarsilClient({ url: server.base })
    const schema = { title: 'string', embedding: 'vector[2]' } as const
    const embedding = { adapter: 'coordinates', dimensions: 2, fields: { embedding: ['title'] } }
    for (const dimensions of [null, '2', 0, 1.5, {}, []]) {
      const bad = await postJson(server.base, '/indexes', {
        name: 'items',
        config: { schema, embedding: { ...embedding, dimensions } },
      })
      expect(bad.status).toBe(400)
      expect(bad.body).toMatchObject({ error: { code: ErrorCodes.EMBEDDING_CONFIG_INVALID } })
    }
    await client.createIndex('items', { schema, embedding })
    await client.insertBatch('items', [
      { id: 'east', title: '3,4,0' },
      { id: 'north', title: '0,1,100' },
    ])
    const result = await client.query('items', {
      vector: { field: 'embedding', text: '3,4,100' },
      document: { vectors: true },
    })
    expect(result.hits.map(hit => hit.id)).toEqual(['east', 'north'])
    expect(result.hits[0].document?.embedding).toEqual([Math.fround(0.6), Math.fround(0.8)])
  } finally {
    await server.stop()
  }
})
