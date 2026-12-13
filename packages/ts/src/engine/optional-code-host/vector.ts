import { createDocIdMap } from '#platform/doc-id-tables'
import { spawnNodeWorker } from '#platform/node-worker'
import { adoptSharedTurns } from '#platform/turn-budget'
import { bindSearchSignal, signalOfSearch } from '../../core/search-stop'
import { isNarsilError } from '../../errors'
import { detectRuntime } from '../../runtime/detect'
import {
  DEFAULT_LINEAR_ALPHA,
  DEFAULT_RANK_CONSTANT,
  FUSION_TIE_INSERTION_LIMIT,
  MAX_LINEAR_ALPHA,
  MIN_LINEAR_ALPHA,
  MIN_RANK_CONSTANT,
} from '../../search/constants'
import { MAX_FILE_BYTES } from '../../serialization/constants'
import { MAX_LAYER_CAP, MAX_M, MIN_M } from '../../vector/hnsw/constants'
import { WORKER_YOUNG_GENERATION_MB } from '../../workers/constants'
import { resolveWorkerEntry } from '../../workers/entry-point'
import { noteThreadSlotGone, noteThreadSlotLive, threadSlotGone } from '../../workers/thread-slot'
import { resolveWorkerCount } from '../../workers/worker-count'
import { MAX_DOC_ID_LENGTH } from '../constants'
import { requirePinnedState } from '../query/state'

export function vectorHostPart() {
  return {
    DEFAULT_LINEAR_ALPHA,
    DEFAULT_RANK_CONSTANT,
    FUSION_TIE_INSERTION_LIMIT,
    MAX_DOC_ID_LENGTH,
    MAX_FILE_BYTES,
    MAX_LAYER_CAP,
    MAX_M,
    MIN_M,
    MAX_LINEAR_ALPHA,
    MIN_LINEAR_ALPHA,
    MIN_RANK_CONSTANT,
    WORKER_YOUNG_GENERATION_MB,
    adoptSharedTurns,
    bindSearchSignal,
    createDocIdMap,
    detectRuntime,
    isNarsilError,
    noteThreadSlotGone,
    noteThreadSlotLive,
    requirePinnedState,
    resolveWorkerCount,
    resolveWorkerEntry,
    signalOfSearch,
    spawnNodeWorker,
    threadSlotGone,
  }
}
