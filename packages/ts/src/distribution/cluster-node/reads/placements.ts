import type { EngineCore } from '../../../engine/core'
import { createEngineIndex, dropEngineIndex } from '../../../engine/index-lifecycle'
import { ErrorCodes, NarsilError } from '../../../errors'
import { createNarsil, type Narsil } from '../../../narsil'
import { engineCoreOf } from '../../../narsil/internals'
import type { NarsilConfig } from '../../../types/config'
import { type IndexMetadataSnapshot, readIndexState } from '../../cluster/index-metadata'
import { indexConfigFromSettings } from '../../cluster/index-settings'
import type { ClusterCoordinator } from '../../coordinator/types'

interface Copy {
  key: string
  identity: string
  generation: number
  synonyms?: string
  ready: Promise<void>
  readers: number
  retired: boolean
}

function current(copy: Copy, snapshot: Pick<IndexMetadataSnapshot, 'record' | 'settings'>): boolean {
  return (
    copy.identity === snapshot.record.indexUuid &&
    copy.generation === (snapshot.settings?.analysisGeneration ?? 0) &&
    copy.synonyms === snapshot.settings?.synonyms?.generation
  )
}

function changed(): never {
  throw new NarsilError(ErrorCodes.SEARCH_STATE_MOVED, 'The remote index changed during search preparation')
}

export function createPlacements(
  coordinator: ClusterCoordinator,
  options: NarsilConfig | undefined,
  onError: (error: unknown) => void,
) {
  const copies = new Map<string, Copy>()
  const closing = new Set<Promise<void>>()
  let engine: Narsil | undefined
  let serial = 0

  function coreOfEngine() {
    return (engine && engineCoreOf(engine)) ?? changed()
  }

  async function load(name: string, copy: Copy, live: EngineCore) {
    const core = coreOfEngine()
    const schema = await coordinator.getSchema(name)
    const state = await readIndexState(coordinator, name)
    if (!schema || !state || !current(copy, state) || copy.retired) changed()
    const config = indexConfigFromSettings(schema, state.settings, name)
    if (state.synonyms.length) config.synonyms = state.synonyms
    config.textStorage = 'memory'
    if (config.vectorPromotion?.storage === 'disk')
      config.vectorPromotion = { ...config.vectorPromotion, storage: 'memory' }
    const embedding = config.embedding
    if (embedding) {
      const adapter =
        typeof embedding.adapter === 'string' ? live.embeddingAdapters.get(embedding.adapter) : options?.embedding
      if (adapter) config.embedding = { ...embedding, adapter }
    }
    await createEngineIndex(core, undefined, copy.key, config, { adapterBinding: 'deferred', indexUuid: copy.identity })
  }

  function discard(copy: Copy) {
    const core = coreOfEngine()
    if (!core.indexRegistry.has(copy.key)) return
    const dropped = dropEngineIndex(core, copy.key).catch(onError)
    closing.add(dropped)
    void dropped.finally(() => closing.delete(dropped))
  }

  function forget(name: string) {
    const copy = copies.get(name)
    if (!copy) return
    copies.delete(name)
    copy.retired = true
    if (copy.readers === 0) discard(copy)
  }

  async function acquire(name: string, snapshot: IndexMetadataSnapshot, live: EngineCore) {
    let copy = copies.get(name)
    if (!copy || !current(copy, snapshot)) {
      forget(name)
      const next: Copy = {
        key: `placement-${++serial}`,
        identity: snapshot.record.indexUuid,
        generation: snapshot.settings?.analysisGeneration ?? 0,
        synonyms: snapshot.settings?.synonyms?.generation,
        readers: 0,
        retired: false,
        ready: Promise.resolve().then(() => load(name, next, live)),
      }
      copies.set(name, next)
      copy = next
    }
    const held = copy
    held.readers++
    function release() {
      if (--held.readers === 0 && held.retired) discard(held)
    }
    try {
      await held.ready
      if (held.retired) changed()
      return { name: held.key, core: coreOfEngine(), release }
    } catch (error) {
      if (copies.get(name) === held) forget(name)
      release()
      throw error
    }
  }

  return {
    acquire,
    forget,
    async start() {
      engine ??= await createNarsil({ workers: { enabled: false }, analysis: options?.analysis })
    },
    async stop() {
      if (!engine) return
      copies.clear()
      await Promise.all(closing)
      for (const entry of coreOfEngine().indexRegistry.values()) {
        if (entry.embeddingAdapterName === null) entry.embeddingAdapter = null
      }
      await engine.shutdown()
      engine = undefined
    },
  }
}

export type Placements = ReturnType<typeof createPlacements>
