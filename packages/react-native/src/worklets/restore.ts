import { scheduleOnRuntime, type WorkletRuntime } from 'react-native-worklets'
import { FILE_CHUNK_BYTES } from '../constants'
import { transferredError } from '../engine/transfer'
import { type Chunk, deliver, type Pull } from './restore-source'

async function* boundedChunks(source: AsyncIterable<Uint8Array>): AsyncGenerator<ArrayBuffer> {
  for await (const bytes of source) {
    for (let at = 0; at < bytes.byteLength; at += FILE_CHUNK_BYTES) {
      yield new Uint8Array(bytes.subarray(at, at + FILE_CHUNK_BYTES)).buffer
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
