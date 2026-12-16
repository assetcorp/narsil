import { ErrorCodes, isNarsilError } from '@delali/narsil/client'
import { type IndexLayout, layoutFromStats, sameLayout } from './layout'
import type { VectorStoreTarget } from './target'

const CODES_OF_A_REPLACED_INDEX: ReadonlySet<string> = new Set([
  ErrorCodes.VECTOR_DIMENSION_MISMATCH,
  ErrorCodes.SEARCH_INVALID_FIELD,
])

export class LayoutCache {
  readonly #target: VectorStoreTarget
  readonly #layouts = new Map<string, Promise<IndexLayout>>()

  constructor(target: VectorStoreTarget) {
    this.#target = target
  }

  async fresh(indexName: string): Promise<IndexLayout> {
    const reading = this.#read(indexName)
    this.#layouts.set(indexName, reading)
    try {
      return await reading
    } catch (error) {
      if (this.#layouts.get(indexName) === reading) this.#layouts.delete(indexName)
      throw error
    }
  }

  async cached(indexName: string): Promise<IndexLayout> {
    const known = this.#layouts.get(indexName)
    if (known === undefined) return this.fresh(indexName)
    try {
      return await known
    } catch {
      return this.fresh(indexName)
    }
  }

  forget(indexName: string): void {
    this.#layouts.delete(indexName)
  }

  async withLayout<T>(indexName: string, read: (layout: IndexLayout) => Promise<T>): Promise<T> {
    const layout = await this.cached(indexName)
    try {
      return await read(layout)
    } catch (error) {
      if (isNarsilError(error) && error.code === ErrorCodes.INDEX_NOT_FOUND) this.forget(indexName)
      if (!isNarsilError(error) || !CODES_OF_A_REPLACED_INDEX.has(error.code)) throw error
      const current = await this.fresh(indexName)
      if (sameLayout(layout, current)) throw error
      return read(current)
    }
  }

  async #read(indexName: string): Promise<IndexLayout> {
    return layoutFromStats(indexName, await this.#target.getStats(indexName))
  }
}
