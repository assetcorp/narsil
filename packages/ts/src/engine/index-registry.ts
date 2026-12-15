import { extractVectorFieldsFromSchema } from '../schema/validator'
import type { EmbeddingAdapter } from '../types/adapters'
import { loadedVectorCode } from '../workers/vector-code'
import type { IndexRegistryEntry } from './registry-entry'

export class IndexRegistry extends Map<string, IndexRegistryEntry> {
  constructor(private readonly adapters: Map<string, EmbeddingAdapter>) {
    super()
  }

  override set(key: string, entry: IndexRegistryEntry) {
    loadedVectorCode()?.updateBinding(this, key, this.adapters, entry, extractVectorFieldsFromSchema)
    return super.set(key, entry)
  }

  override delete(key: string) {
    loadedVectorCode()?.updateBinding(this, key, this.adapters)
    return super.delete(key)
  }

  override clear() {
    loadedVectorCode()?.clearBindings(this)
    super.clear()
  }
}
