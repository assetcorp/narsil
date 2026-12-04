import type { CallProperties, ClientUnaryCall } from '@grpc/grpc-js'
import { ErrorCodes, NarsilError } from '../../../errors'
import type { EtcdAuthentication } from './authentication'

const ETCD_WATCH_METHOD_PATH = '/etcdserverpb.Watch/Watch'
const ETCD_REQUIRE_LEADER_METADATA_KEY = 'hasleader'
const ETCD_REQUIRE_LEADER_METADATA_VALUE = 'true'

export function createEtcdClientCalls() {
  const active = new Set<ClientUnaryCall>()
  let closed = false

  function assertOpen(): void {
    if (closed) throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Coordinator has been shut down')
  }

  return {
    assertOpen,
    track<Request, Response>(
      properties: CallProperties<Request, Response>,
      auth?: EtcdAuthentication,
    ): CallProperties<Request, Response> {
      assertOpen()
      const { call } = properties
      active.add(call)
      call.once('status', () => active.delete(call))
      const watch = properties.methodDefinition.path === ETCD_WATCH_METHOD_PATH
      if (!watch && auth === undefined) return properties
      const metadata = properties.metadata.clone()
      auth?.authorize(metadata, call)
      if (watch) metadata.set(ETCD_REQUIRE_LEADER_METADATA_KEY, ETCD_REQUIRE_LEADER_METADATA_VALUE)
      return { ...properties, metadata }
    },
    async close(): Promise<void> {
      closed = true
      await Promise.all(
        [...active].map(
          call =>
            new Promise<void>(resolve => {
              call.once('status', () => resolve())
              call.cancel()
            }),
        ),
      )
    },
  }
}
