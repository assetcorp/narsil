import { ErrorCodes, NarsilError } from '#platform/vector-host'
import type { EngineCore } from '../engine/core'
import type { IndexRegistryEntry } from '../engine/registry-entry'
import type { extractVectorFieldsFromSchema } from '../schema/validator'
import type { EmbeddingAdapter } from '../types/adapters'

type Registry = Map<string, IndexRegistryEntry>
type Requirement = { index: string; length: number; implicit: boolean }

class Requirements {
  readonly entries = new Map<string, Requirement>()
  shortest?: Requirement
  longest?: Requirement
  shortestImplicit?: Requirement

  add(item: Requirement) {
    this.entries.set(item.index, item)
    if (!this.shortest || item.length < this.shortest.length) this.shortest = item
    if (!this.longest || item.length > this.longest.length) this.longest = item
    if (item.implicit && (!this.shortestImplicit || item.length < this.shortestImplicit.length)) {
      this.shortestImplicit = item
    }
  }

  remove(index: string) {
    const item = this.entries.get(index)
    this.entries.delete(index)
    if (item !== this.shortest && item !== this.longest && item !== this.shortestImplicit) return
    this.shortest = this.longest = this.shortestImplicit = undefined
    for (const remaining of this.entries.values()) this.add(remaining)
  }
}

const bindings = new WeakMap<Registry, Map<string, Requirements>>()

export function clearBindings(registry: Registry) {
  bindings.delete(registry)
}

export function updateBinding(
  registry: Registry,
  index: string,
  adapters: Map<string, EmbeddingAdapter>,
  entry?: IndexRegistryEntry,
  vectors?: typeof extractVectorFieldsFromSchema,
) {
  let groups = bindings.get(registry)
  const previous = registry.get(index)?.embeddingAdapterName
  if (previous && groups) {
    const old = groups.get(previous)
    old?.remove(index)
    if (!old?.entries.size) groups.delete(previous)
  }
  const name = entry?.embeddingAdapterName
  const embedding = entry?.config.embedding
  if (!name || !entry || !embedding || !vectors) return
  const length = embedding.dimensions ?? vectors(entry.config.schema).get(Object.keys(embedding.fields)[0])
  if (length === undefined) throw new NarsilError(ErrorCodes.EMBEDDING_CONFIG_INVALID, 'Missing embedding field')
  if (!groups) {
    groups = new Map()
    bindings.set(registry, groups)
  }
  const group = groups.get(name) ?? new Requirements()
  group.add({ index, length, implicit: embedding.dimensions === undefined })
  groups.set(name, group)
  Object.defineProperty(entry, 'embeddingAdapter', {
    configurable: true,
    enumerable: true,
    get: () => adapters.get(name) ?? null,
  })
}

export function checkBindings(
  core: EngineCore,
  name: string,
  range: Pick<EmbeddingAdapter, 'dimensions' | 'minDimensions'>,
) {
  for (const registry of [core.indexRegistry, core.restoringBindings]) {
    checkRegistry(registry, name, range.dimensions, range.minDimensions)
  }
}

function checkRegistry(registry: Registry, name: string, full: number, minimum = full) {
  const group = bindings.get(registry)?.get(name)
  if (!group) return
  for (const item of [group.shortest, group.longest, group.shortestImplicit]) {
    if (!item || (item.length >= (item.implicit ? full : minimum) && item.length <= full)) continue
    throw new NarsilError(
      ErrorCodes.EMBEDDING_DIMENSION_MISMATCH,
      `Cannot bind embedding adapter "${name}" to index "${item.index}": the index requires ${item.length} dimensions`,
      { indexName: item.index, adapter: name },
    )
  }
}
