import type { ClientUnaryCall, Metadata } from '@grpc/grpc-js'
import type { Etcd3, IOptions } from 'etcd3'

export interface EtcdAuthentication {
  prepare(endpoint: string): Promise<void> | undefined
  settled(): Promise<void> | undefined
  authorize(metadata: Metadata, call: ClientUnaryCall): void
}

export function createEtcdAuthentication(
  credentials: NonNullable<IOptions['auth']>,
  open: (endpoint: string) => Etcd3,
  assertOpen: () => void,
  tokenRejected: (details: string) => boolean,
): EtcdAuthentication {
  let session = { token: '', valid: false }
  let pending: Promise<void> | undefined

  async function authenticate(endpoint: string): Promise<void> {
    assertOpen()
    const client = open(endpoint)
    try {
      const { token } = await client.auth.authenticate({ name: credentials.username, password: credentials.password })
      session = { token, valid: true }
    } finally {
      client.close()
    }
  }

  return {
    settled: () => pending?.catch(() => {}),
    prepare(endpoint) {
      if (session.valid) return
      pending ??= authenticate(endpoint).finally(() => {
        pending = undefined
      })
      return pending
    },
    authorize(metadata, call) {
      const sent = session
      metadata.set('token', sent.token)
      call.once('status', status => {
        if (status.code !== 0 && tokenRejected(status.details)) sent.valid = false
      })
    },
  }
}
