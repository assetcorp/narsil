import type { FetchFunction } from '@delali/narsil/client'
import { SNAPSHOT_ERROR_LIMIT_BYTES, SNAPSHOT_READ_BYTES } from './constants'
import type { NarsilSnapshotNetwork } from './specs/snapshot-network.nitro'

export const fetchSnapshot: FetchFunction = async (url, init) => {
  const { NitroModules } = await import('react-native-nitro-modules')
  const network = NitroModules.createHybridObject<NarsilSnapshotNetwork>('NarsilSnapshotNetwork')
  const id = crypto.randomUUID()
  const signal = init.signal
  const headers: Record<string, string> = {}
  new Headers(init.headers).forEach((value, key) => {
    headers[key] = value
  })
  let closed = false
  function close(): void {
    if (closed) return
    closed = true
    signal?.removeEventListener('abort', close)
    network.cancel(id)
  }
  if (signal?.aborted) throw new Error('The snapshot request was cancelled')
  signal?.addEventListener('abort', close)
  try {
    const head = await network.open(id, url, headers)
    if (closed) throw new Error('The snapshot request was cancelled')
    if (head.status < 200 || head.status >= 300) {
      const decoder = new TextDecoder()
      let text = ''
      let bytes = 0
      for (;;) {
        const part = await network.read(id, SNAPSHOT_READ_BYTES)
        if (part === null) break
        const chunk = new Uint8Array(part)
        bytes += chunk.byteLength
        if (bytes > SNAPSHOT_ERROR_LIMIT_BYTES) throw new Error('The snapshot error response exceeds the size limit')
        text += decoder.decode(chunk, { stream: true })
      }
      close()
      return new Response(text + decoder.decode(), head)
    }
    const response = new Response(null, head)
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          try {
            const part = await network.read(id, SNAPSHOT_READ_BYTES)
            if (part !== null) controller.enqueue(new Uint8Array(part))
            else {
              close()
              controller.close()
            }
          } catch (error) {
            close()
            controller.error(error)
          }
        },
        cancel: close,
      },
      { highWaterMark: 0 },
    )
    Object.defineProperty(response, 'body', { value: body })
    return response
  } catch (error) {
    close()
    throw error
  }
}
