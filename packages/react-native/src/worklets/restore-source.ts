import { scheduleOnRN } from 'react-native-worklets'
import { rebuiltError } from '../errors'
import type { TransferredError } from '../transferred'

export type Chunk = ArrayBuffer | TransferredError | null
export type Pull = (id: number) => void
const reads = new Map<number, (chunk: Chunk) => void>()

export function deliver(id: number, chunk: Chunk): void {
  const read = reads.get(id)
  reads.delete(id)
  read?.(chunk)
}

export async function* engineChunks(id: number, pull: Pull): AsyncGenerator<Uint8Array> {
  try {
    for (;;) {
      const chunk = await new Promise<Chunk>(resolve => {
        reads.set(id, resolve)
        scheduleOnRN(pull, id)
      })
      if (chunk === null) return
      if (!(chunk instanceof ArrayBuffer)) throw rebuiltError(chunk)
      yield new Uint8Array(chunk)
    }
  } finally {
    reads.delete(id)
  }
}
