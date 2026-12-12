import type { OptionalCodeHost } from '../engine/optional-code-host'

type EngineNames = Pick<
  OptionalCodeHost,
  | 'ErrorCodes'
  | 'MAX_DOC_ID_LENGTH'
  | 'MAX_FILE_BYTES'
  | 'NarsilError'
  | 'adoptSharedTurns'
  | 'compareCodePoints'
  | 'threadSlotGone'
>

export let ErrorCodes: EngineNames['ErrorCodes']
export let MAX_DOC_ID_LENGTH: EngineNames['MAX_DOC_ID_LENGTH']
export let MAX_FILE_BYTES: EngineNames['MAX_FILE_BYTES']
export let NarsilError: EngineNames['NarsilError']
export type NarsilError = InstanceType<EngineNames['NarsilError']>
export let adoptSharedTurns: EngineNames['adoptSharedTurns']
export let compareCodePoints: EngineNames['compareCodePoints']
export let threadSlotGone: EngineNames['threadSlotGone']

export function bindVectorCoreHost(host: EngineNames): void {
  ;({
    ErrorCodes,
    MAX_DOC_ID_LENGTH,
    MAX_FILE_BYTES,
    NarsilError,
    adoptSharedTurns,
    compareCodePoints,
    threadSlotGone,
  } = host)
}
export {
  GRAPH_LOCK_WAIT_DEADLINE_MS,
  GRAPH_LOCK_WAIT_SLICE_MS,
  LOCK_SPIN_ITERATIONS,
  LOCK_WAIT_SLICE_MS,
  MAX_DOC_ID_TABLE_BYTES,
  MAX_DOC_ID_TABLE_BYTES_IN_A_BROWSER,
  MAX_VECTOR_ORDINALS,
  MAX_VECTOR_ORDINALS_IN_A_BROWSER,
  MAX_WASM_PAGES,
  NATIVE_ATTACH_RETRY_MS,
  NATIVE_THREAD_SEARCH_SLOTS,
  UNPLACED_FLAG_CHUNK_ORDINALS,
  VECTOR_BLOCK_BYTES_IN_A_BROWSER,
  VECTOR_BLOCK_INITIAL_SLOTS,
  VECTOR_BLOCK_MAX_BYTES,
  VECTOR_SCRATCH_SLOTS,
  VECTOR_STORE_INITIAL_CAPACITY,
  WASM_PAGE_BYTES,
} from './constants'
export {
  COMPACTION_ABSOLUTE_THRESHOLD,
  COMPACTION_TOMBSTONE_RATIO,
  CONNECT_RESTARTS_BEFORE_ONE_PASS,
  CONNECT_STEPS_BETWEEN_CLOCK_CHECKS,
  DEFAULT_EF_SEARCH,
  DEFAULT_HNSW_M,
  EARLIER_RELEASE_MIN_M,
  FARTHEST_REJECTED_LINKS_KEPT,
  INITIAL_LIST_CAPACITY,
  INITIAL_UPPER_SLOTS,
  MAX_LAYER_CAP,
  MAX_M,
  MIN_M,
  NEAREST_LINK_FALLBACK_HOSTS,
  PLACEMENT_ROOM_REQUESTS,
} from './hnsw/constants'
