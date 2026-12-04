import { AsyncLocalStorage } from 'node:async_hooks'
import { subscribe } from 'node:diagnostics_channel'
import { ClientRequest } from 'node:http'
import type { Socket } from 'node:net'

const connecting = new AsyncLocalStorage<EtcdProxyConnections>()
let subscribed = false

export class EtcdProxyConnections {
  private readonly sockets = new Set<Socket>()
  private closed = false

  constructor() {
    if (!subscribed) {
      subscribe('http.client.request.start', message => connecting.getStore()?.onRequest(message))
      subscribed = true
    }
  }

  connect<T>(start: () => T): T {
    return connecting.run(this, start)
  }

  async close(): Promise<void> {
    this.closed = true
    await Promise.all(
      [...this.sockets].map(
        socket =>
          new Promise<void>(resolve => {
            if (socket.closed) return resolve()
            socket.once('close', resolve)
            socket.destroy()
          }),
      ),
    )
  }

  private onRequest(message: unknown): void {
    if (typeof message !== 'object' || message === null || !('request' in message)) return
    const { request } = message
    if (!(request instanceof ClientRequest) || request.method !== 'CONNECT') return
    const socket = request.socket
    if (socket === null) return
    if (this.closed) {
      socket.destroy()
      return
    }
    this.sockets.add(socket)
    const forget = () => this.sockets.delete(socket)
    socket.once('close', forget)
    request.once('connect', response => {
      socket.removeListener('close', forget)
      socket.once('close', forget)
      if (response.statusCode !== 200) socket.destroy()
    })
  }
}
