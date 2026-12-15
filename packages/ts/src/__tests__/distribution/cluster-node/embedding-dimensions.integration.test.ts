import { expect, it } from 'vitest'
import { createClusterNode } from '../../../distribution/cluster-node'
import type { ClusterNode } from '../../../distribution/cluster-node/types'
import { createInMemoryCoordinator } from '../../../distribution/coordinator'
import { createInMemoryNetwork, createInMemoryTransport } from '../../../distribution/transport'
import type { NodeTransport } from '../../../distribution/transport/types'
import { ErrorCodes } from '../../../errors'
import type { EmbeddingAdapter } from '../../../types/adapters'
import { waitForActiveAllocation } from './cluster-harness'

it('embeds once at the coordinator across partitions and lengths and retires a replaced index', async () => {
  const coordinator = createInMemoryCoordinator()
  const network = createInMemoryNetwork()
  const transports: NodeTransport[] = []
  const nodes: ClusterNode[] = []
  const calls: string[] = []
  const closed: string[] = []
  const reranked: string[] = []
  const query = { vector: { field: 'embedding', text: '3,4,0,12' } }
  try {
    for (const nodeId of ['first', 'second', 'router']) {
      const transport = createInMemoryTransport(nodeId, network)
      transports.push(transport)
      const coordinates: EmbeddingAdapter = {
        dimensions: 4,
        minDimensions: 2,
        async embed(input, purpose) {
          if (purpose === 'query') calls.push(nodeId)
          return Float32Array.from(input.split(',').map(Number))
        },
        async shutdown() {
          closed.push(nodeId)
        },
      }
      const node = await createClusterNode({
        coordinator,
        transport,
        address: `${nodeId}:9200`,
        nodeId,
        roles: nodeId === 'router' ? ['coordinator', 'controller'] : ['data'],
        engine: { embeddingAdapters: { coordinates }, workers: { enabled: false } },
      })
      await node.start()
      nodes.push(node)
    }
    const router = nodes[2]
    router.registerRerankAdapter('compare', {
      async rerank(text, documents) {
        reranked.push(text)
        return documents.map(document => (document.startsWith('0') ? 1 : 0))
      },
    })
    async function populate(index: string, dimensions: number) {
      await nodes[0].createIndex(
        index,
        {
          schema: { title: 'string', embedding: `vector[${dimensions}]` },
          embedding: { adapter: 'coordinates', dimensions, fields: { embedding: ['title'] } },
        },
        { partitionCount: 4, replicationFactor: 0 },
      )
      const allocation = await waitForActiveAllocation(coordinator, index)
      expect(new Set([...allocation.assignments.values()].map(item => item.primary)).size).toBe(2)
      const inserted = await router.insertBatch(index, [
        { id: 'near', title: '3,4,0,0' },
        { id: 'far', title: '0,1,0,12' },
      ])
      expect(inserted.failed).toEqual([])
    }
    await populate('short', 2)
    await populate('long', 4)
    expect((await router.preflight('short', query)).count).toBe(2)
    expect(calls.splice(0)).toEqual(['router'])
    const page = await router.query('short', { ...query, limit: 1 })
    expect(page.hits[0].id).toBe('near')
    expect(calls.splice(0)).toEqual(['router'])
    expect(page.cursor).toBeDefined()
    const next = await router.query('short', { ...query, limit: 1, searchAfter: page.cursor })
    expect(next.hits[0].id).toBe('far')
    expect(calls.splice(0)).toEqual(['router'])
    await expect(
      router.query('short', { vector: { field: 'embedding', text: '3,4,0,0' }, limit: 1, searchAfter: page.cursor }),
    ).rejects.toMatchObject({ code: ErrorCodes.SEARCH_INVALID_CURSOR })
    calls.length = 0
    const rerank = await router.query('short', {
      ...query,
      rerank: { adapter: 'compare', fields: ['title'], window: 2 },
      limit: 2,
    })
    expect(rerank.hits[0].id).toBe('far')
    expect(reranked).toEqual([query.vector.text])
    expect(calls.splice(0)).toEqual(['router'])
    const searches = [
      { index: 'short', query },
      { index: 'long', query },
    ]
    const independent = await router.multiQuery({ searches })
    expect(independent.results).toMatchObject([
      { result: { hits: [{ id: 'near' }, { id: 'far' }] } },
      { result: { hits: [{ id: 'far' }, { id: 'near' }] } },
    ])
    expect(calls.splice(0)).toEqual(['router'])
    const merged = () => router.multiQuery({ mode: 'merged', searches, merge: { ranking: 'rank', limit: 2 } })
    for (const result of await Promise.all([merged(), merged()])) {
      expect(result.hits.map(hit => [hit.index, hit.id])).toEqual([
        ['long', 'far'],
        ['short', 'near'],
      ])
    }
    expect(calls.splice(0)).toEqual(['router', 'router'])
    await nodes[0].dropIndex('short')
    await populate('short', 4)
    expect((await merged()).hits.map(hit => hit.id)).toEqual(['far', 'far'])
    expect(calls).toEqual(['router'])
    expect(closed).toEqual([])
  } finally {
    for (const node of nodes.reverse()) await node.shutdown()
    for (const transport of transports) await transport.shutdown()
    await coordinator.shutdown()
  }
  expect(closed.sort()).toEqual(['first', 'router', 'second'])
}, 30000)
