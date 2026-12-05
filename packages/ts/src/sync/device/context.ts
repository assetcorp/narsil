import type { NarsilClient } from '../../client/client'
import type { RequestOptions } from '../../client/options'
import { ClientErrorCodes, NarsilError } from '../../errors'
import { BACKOFF_DOUBLINGS_LIMIT } from './constants'
import type { QueueMirror } from './queue'
import type { Serial } from './stores/serial'
import type { DeviceSyncEngine, DeviceSyncOptions, DeviceSyncStore } from './types'

export interface Changes {
  notify(): void
  next(): Promise<void>
}

export function createChanges(): Changes {
  let waiters: Array<() => void> = []
  return {
    notify() {
      const woken = waiters
      waiters = []
      for (const wake of woken) wake()
    },
    next() {
      return new Promise(resolve => waiters.push(resolve))
    },
  }
}

export interface DeviceContext {
  options: DeviceSyncOptions
  engine: DeviceSyncEngine
  indexName: string
  store: DeviceSyncStore
  client: NarsilClient
  work: Serial
  queue: QueueMirror
  changes: Changes
  report(error: unknown): void
  credential(): Promise<string | null>
  requestOptions(): Promise<RequestOptions>
  makeDurable(): Promise<void>
  stopped(): boolean
  pause(delayMs: number): Promise<void>
}

export function backoffDelayMs(attempt: number, minimumMs: number, maximumMs: number): number {
  const ceiling = Math.min(maximumMs, minimumMs * 2 ** Math.min(attempt, BACKOFF_DOUBLINGS_LIMIT))
  return Math.round(ceiling / 2 + (Math.random() * ceiling) / 2)
}

export async function readCredential(
  signal: AbortSignal,
  read: DeviceSyncOptions['credential'],
): Promise<string | null> {
  const stopped = () => new NarsilError(ClientErrorCodes.CLIENT_REQUEST_ABORTED, 'Device sync stopped')
  if (signal.aborted) throw stopped()
  if (read === undefined) return null
  let abort: (() => void) | undefined
  try {
    return await new Promise<string | null>((resolve, reject) => {
      abort = () => reject(stopped())
      signal.addEventListener('abort', abort)
      Promise.resolve(read()).then(resolve, reject)
    })
  } finally {
    if (abort !== undefined) signal.removeEventListener('abort', abort)
  }
}
