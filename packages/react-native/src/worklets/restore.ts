import { scheduleOnRN, scheduleOnRuntime, type WorkletRuntime } from 'react-native-worklets'
import { FILE_CHUNK_BYTES } from '../constants'
import { transferredError } from '../engine/transfer'
import { rebuiltError } from '../errors'
import type { TransferredError } from '../transferred'

type Chunk = ArrayBuffer | TransferredError | null
type Pull = (id: number) => void
const reads = new Map<number, (chunk: Chunk) => void>()

function deliver(id: number, chunk: Chunk): void {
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

async function* boundedChunks(source: AsyncIterable<Uint8Array>): AsyncGenerator<ArrayBuffer> {
  for await (const bytes of source) {
    for (let at = 0; at < bytes.byteLength; at += FILE_CHUNK_BYTES) {
      yield bytes.slice(at, at + FILE_CHUNK_BYTES).buffer
    }
  }
}

export async function restoreInChunks(
  runtime: WorkletRuntime,
  source: AsyncIterable<Uint8Array>,
  restore: (pull: Pull) => Promise<unknown>,
): Promise<void> {
  const chunks = boundedChunks(source)
  function answer(id: number, chunk: Chunk): void {
    scheduleOnRuntime(
      runtime,
      (callId: number, part: Chunk) => {
        'worklet'
        deliver(callId, part)
      },
      id,
      chunk,
    )
  }
  function pull(id: number): void {
    chunks.next().then(
      part => answer(id, part.done ? null : part.value),
      error => answer(id, transferredError(error)),
    )
  }
  try {
    await restore(pull)
  } finally {
    await chunks.return(undefined)
  }
}
