import { ClientErrorCodes, NarsilError } from '../../errors'
import type { DeviceSyncOptions, SnapshotMemoryCheck } from './types'

export function createSnapshotChoice(choose: DeviceSyncOptions['chooseSnapshotLoad']) {
  let explicitLoad: (() => void) | null = null
  return {
    load() {
      explicitLoad?.()
    },
    async request(check: SnapshotMemoryCheck, signal: AbortSignal): Promise<'load' | 'keep'> {
      if (choose === undefined) return 'load'
      let cleanup: (() => void) | undefined
      try {
        return await new Promise<'load' | 'keep'>((resolve, reject) => {
          const abort = () =>
            reject(new NarsilError(ClientErrorCodes.CLIENT_REQUEST_ABORTED, 'The snapshot load was cancelled'))
          if (signal.aborted) return abort()
          explicitLoad = () => resolve('load')
          signal.addEventListener('abort', abort, { once: true })
          cleanup = () => signal.removeEventListener('abort', abort)
          Promise.resolve(choose(check)).then(resolve, reject)
        })
      } finally {
        explicitLoad = null
        cleanup?.()
      }
    },
  }
}
