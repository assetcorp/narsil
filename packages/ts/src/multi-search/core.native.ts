import { loadNativeCore } from '#platform/native-core'
import type { ComparableSortValue, SortDirection } from '../core/ordering'
import { requireLoadedOptionalReads } from '../engine/optional-reads-code'
import { ErrorCodes, NarsilError } from '../errors'
import { nativeSearchCoreIsEnabled } from '../vector/native/backend'
import type { MultiSearchCore } from './core'

export { scoreMergedKeywords } from './selection.native'

export function multiSearchCore(): MultiSearchCore | null {
  return nativeSearchCoreIsEnabled() ? loadNativeCore() : null
}

export function nativeSort(
  keys: readonly (readonly ComparableSortValue[])[],
  directions: readonly SortDirection[],
  identities: Uint32Array,
) {
  const core = multiSearchCore()
  if (!core || !keys.length) return
  const { allocateSortValues, createValueStore } = requireLoadedOptionalReads()
  const count = keys.length
  const live = new Uint32Array(Math.ceil(count / 32)).fill(0xffffffff)
  const order = Uint8Array.from([...directions, 'asc'], direction => Number(direction === 'desc'))
  const columns = Array.from(order, (_, field) => {
    const store = createValueStore()
    for (let at = 0; at < count; at++)
      store.set(at, field === directions.length ? identities[at] : (keys[at][field] ?? null))
    return {
      current: store.regions(count),
      values: allocateSortValues(0, 0),
      ranks: new Int32Array(),
      ordered: new Uint32Array(),
      dirty: live,
    }
  })
  const output = new Uint32Array(count)
  const selected = core.sortSelect(columns, order, live, live, count, null, null, output)
  if (selected !== count)
    throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Cannot order merged sort keys', { selected })
  return output
}
