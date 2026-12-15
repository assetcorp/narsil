import { decode, encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { createClusterNode } from '../../../distribution/cluster-node'
import { createInMemoryCoordinator } from '../../../distribution/coordinator'
import { createInMemoryNetwork, createInMemoryTransport } from '../../../distribution/transport'
import { ErrorCodes } from '../../../errors'
import type { EmbeddingAdapter, RerankAdapter } from '../../../types/adapters'
import { createSearchHold } from '../../integration/search-hold'
import { makeQueryParams } from '../query/routing/fixtures'
import { waitForActiveAllocation } from './cluster-harness'

const query = { vector: { field: 'direction', text: '1,0' } }
const searches = [{ index: 'places', query }]
const missing = { code: ErrorCodes.INDEX_NOT_FOUND }

const coordinates: EmbeddingAdapter = {
  dimensions: 2,
  async embed(input) {
    return Float32Array.from(input.split(',').map(Number))
  },
}

async function startCluster(adapter: EmbeddingAdapter = coordinates, hold = createSearchHold()) {
  const coordinator = createInMemoryCoordinator()
  const network = createInMemoryNetwork()
  const dataTransport = createInMemoryTransport('data', network)
  const routerTransport = createInMemoryTransport('router', network)
  const reversed: EmbeddingAdapter = {
    dimensions: 2,
    async embed(input) {
      return Float32Array.from(input.split(',').reverse().map(Number))
    },
  }
  const data = await createClusterNode({
    nodeId: 'data',
    address: 'data:9200',
    roles: ['controller', 'data'],
    coordinator,
    transport: dataTransport,
    engine: { embeddingAdapters: { coordinates, reversed }, plugins: [hold.plugin], workers: { enabled: false } },
  })
  const router = await createClusterNode({
    nodeId: 'router',
    address: 'router:9200',
    roles: ['coordinator'],
    coordinator,
    transport: routerTransport,
    engine: { embeddingAdapters: { coordinates: adapter, alias: adapter, reversed }, workers: { enabled: false } },
  })
  async function populate(model: string) {
    await data.createIndex(
      'places',
      {
        schema: { label: 'string', direction: 'vector[2]' },
        embedding: { adapter: model, fields: { direction: ['label'] } },
      },
      { partitionCount: 1, replicationFactor: 0 },
    )
    await waitForActiveAllocation(coordinator, 'places')
    await data.insert('places', { label: '1,0' }, 'east')
    await data.insert('places', { label: '0,1' }, 'north')
  }
  async function stop() {
    hold.release()
    await router.shutdown()
    await data.shutdown()
    await routerTransport.shutdown()
    await dataTransport.shutdown()
    await coordinator.shutdown()
  }
  try {
    await data.start()
    await router.start()
    await populate('coordinates')
    return { data, router, populate, stop, routerTransport }
  } catch (error) {
    await stop()
    throw error
  }
}

it('rejects a vector when another node replaces the model during embedding', async () => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const { router, data, populate, stop } = await startCluster({
    dimensions: 2,
    async embed(input) {
      started.resolve()
      await release.promise
      return Float32Array.from(input.split(',').map(Number))
    },
  })
  try {
    const pending = router.query('places', query)
    await started.promise
    await data.dropIndex('places')
    await populate('reversed')
    release.resolve()
    await expect(pending).rejects.toMatchObject(missing)
    expect((await router.query('places', query)).hits[0].id).toBe('east')
  } finally {
    release.resolve()
    await stop()
  }
}, 30_000)

it('lets the adapter drop the index during preflight and independent and merged searches', async () => {
  const cluster = await startCluster({
    dimensions: 2,
    async embed(input) {
      await cluster.router.dropIndex('places')
      await cluster.populate('reversed')
      return Float32Array.from(input.split(',').map(Number))
    },
  })
  const { router, data, populate, stop } = cluster
  try {
    await expect(router.preflight('places', query)).rejects.toMatchObject(missing)
    await data.dropIndex('places')
    await populate('coordinates')
    expect((await router.multiQuery({ searches })).results).toMatchObject([{ error: missing }])
    await data.dropIndex('places')
    await populate('coordinates')
    await expect(router.multiQuery({ mode: 'merged', searches })).rejects.toMatchObject(missing)
    expect((await router.multiQuery({ mode: 'merged', searches })).hits[0].id).toBe('east')
  } finally {
    await stop()
  }
}, 30_000)

it('discards the ranking when the reranker replaces the index', async () => {
  let closed = 0
  const rerank = { adapter: 'distance', fields: ['label'], window: 2, query: '1,0' }
  const distance: EmbeddingAdapter & RerankAdapter = {
    ...coordinates,
    async rerank(text, documents) {
      await router.dropIndex('places')
      await populate('reversed')
      return documents.map(document => Number(document === text))
    },
    async shutdown() {
      closed++
    },
  }
  const { router, populate, stop } = await startCluster(distance)
  try {
    router.registerRerankAdapter('distance', distance)
    await expect(router.query('places', { ...query, rerank, limit: 2 })).rejects.toMatchObject(missing)
    await expect(router.multiQuery({ mode: 'merged', searches, merge: { rerank, limit: 2 } })).rejects.toMatchObject(
      missing,
    )
  } finally {
    await stop()
  }
  expect(closed).toBe(1)
}, 30_000)

it('answers older coordinators that omit the index UUID', async () => {
  const { routerTransport, stop } = await startCluster()
  try {
    const params = { ...makeQueryParams({ term: null }), vector: { field: 'direction', value: [1, 0] } }
    const payload = encode({ indexName: 'places', partitionIds: [0], params })
    for (const type of ['query.search', 'query.preflight']) {
      const response = await routerTransport.send('data', { type, payload, requestId: type, sourceId: 'router' })
      expect(response.type).toBe(`${type}_result`)
      expect(decode(response.payload)).toMatchObject(
        type === 'query.search' ? { results: [{ totalHits: 2 }] } : { count: 2 },
      )
    }
  } finally {
    await stop()
  }
}, 30_000)

it('checks the identity again after a data node suspends a search or preflight before reading', async () => {
  const hold = createSearchHold()
  const { router, data, populate, stop } = await startCluster(coordinates, hold)
  try {
    const held = hold.hold(2)
    const pending = Promise.allSettled([router.query('places', query), router.preflight('places', query)])
    await held
    await data.dropIndex('places')
    await populate('reversed')
    hold.release()
    expect(await pending).toMatchObject([
      { status: 'rejected', reason: missing },
      { status: 'rejected', reason: missing },
    ])
  } finally {
    await stop()
  }
}, 30_000)

it('cancels every coordinating embedding before draining the node and closes the shared adapter once', async () => {
  const started = Promise.withResolvers<void>()
  const signals: AbortSignal[] = []
  const pendingAtShutdown: number[] = []
  let pending = 0
  const { router, stop } = await startCluster({
    dimensions: 2,
    async embed(_, __, signal) {
      if (!signal) throw new Error('Missing cancellation signal')
      signals.push(signal)
      pending++
      if (signals.length === 4) started.resolve()
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      pending--
      throw signal.reason
    },
    async shutdown() {
      pendingAtShutdown.push(pending)
    },
  })
  try {
    const queries = Promise.allSettled([
      router.query('places', query),
      router.preflight('places', query),
      router.multiQuery({ searches }),
      router.multiQuery({ mode: 'merged', searches }),
    ])
    await started.promise
    await Promise.all([router.shutdown(), router.shutdown()])
    expect(signals.every(signal => signal.aborted)).toBe(true)
    expect((await queries).every(result => result.status === 'rejected')).toBe(true)
    expect(pendingAtShutdown).toEqual([0])
  } finally {
    await stop()
  }
}, 30_000)
