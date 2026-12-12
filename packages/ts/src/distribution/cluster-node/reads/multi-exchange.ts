import { encode } from '@msgpack/msgpack'
import { generateId } from '../../../core/id-generator'
import type { SearchPatternWork } from '../../../core/pattern-index/work-meter'
import { ErrorCodes, NarsilError } from '../../../errors'
import { MAX_RESPONSE_BYTES } from '../../../multi-search/constants'
import { requireBudget } from '../../../multi-search/independent'
import { decode } from '../../../serialization/msgpack'
import type { StatsResultPayload, WireQueryParams } from '../../transport/types'
import { TransportErrorCodes } from '../../transport/types'
import { readRejectionOf, refuseDecodeWithoutRoom, sendToNode } from '../node-messaging'
import type { ClusterReadDeps } from './scatter'

export interface Source {
  indexName: string
  indexUuid: string
  partitionId: number
  node: string
  params: WireQueryParams
  stats?: StatsResultPayload
  contextId?: string
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
export function malformed(): never {
  throw new NarsilError(TransportErrorCodes.DECODE_FAILED, 'Invalid merged search answer')
}
export function verified<T>(decodeAnswer: () => T) {
  try {
    return decodeAnswer()
  } catch {
    malformed()
  }
}
export function exchange(deps: ClusterReadDeps, work: SearchPatternWork, signal: AbortSignal) {
  let bytes = 0
  let candidates = 0
  function charge(count: number) {
    candidates += count
    requireBudget(candidates)
  }
  async function send(
    source: Source,
    operation: 'open' | 'stats' | 'search' | 'ranks' | 'fetch' | 'close',
    body: object,
  ) {
    const { indexName, indexUuid, partitionId, node, contextId } = source
    const closing = operation === 'close'
    if (!closing) signal.throwIfAborted()
    const workLimit = closing ? 0 : work.remaining()
    const requestId = generateId()
    const payload = encode({
      operation,
      indexName,
      indexUuid,
      partitionId,
      ...(contextId ? { contextId } : {}),
      workLimit,
      body,
    })
    let reported = false
    try {
      const response = await sendToNode(deps.config, node, {
        type: 'query.multi',
        requestId,
        sourceId: deps.nodeId,
        payload,
      })
      if (response.sourceId !== node || response.requestId !== requestId) malformed()
      if (!closing) {
        bytes += response.payload.byteLength
        if (bytes > MAX_RESPONSE_BYTES)
          throw new NarsilError(
            ErrorCodes.SEARCH_RESPONSE_TOO_LARGE,
            'Merged partition replies exceed the response budget',
          )
      }
      refuseDecodeWithoutRoom(response.payload)
      const result: unknown = verified(() => decode(response.payload))
      if (!record(result)) malformed()
      if (response.type === 'query.multi.error') throw readRejectionOf(result, node, indexName)
      if (
        response.type !== 'query.multi_result' ||
        result.operation !== operation ||
        result.indexName !== indexName ||
        result.indexUuid !== indexUuid ||
        result.partitionId !== partitionId ||
        typeof result.contextId !== 'string' ||
        !result.contextId ||
        (contextId !== undefined && contextId !== result.contextId) ||
        !record(result.body)
      )
        malformed()
      source.contextId = result.contextId
      const used = result.workUsed
      if (typeof used !== 'number' || !Number.isSafeInteger(used) || used < 0 || used > workLimit) malformed()
      if (!closing) {
        reported = true
        work.add(used)
        signal.throwIfAborted()
      }
      return result.body
    } finally {
      if (!closing && !reported) work.add(workLimit)
    }
  }
  return { send, charge }
}
export type Exchange = ReturnType<typeof exchange>
