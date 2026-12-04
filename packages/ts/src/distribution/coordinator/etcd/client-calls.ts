import type { CallProperties, ClientUnaryCall } from '@grpc/grpc-js'
import { ErrorCodes, NarsilError } from '../../../errors'

const ETCD_WATCH_METHOD_PATH = '/etcdserverpb.Watch/Watch'
const ETCD_REQUIRE_LEADER_METADATA_KEY = 'hasleader'
const ETCD_REQUIRE_LEADER_METADATA_VALUE = 'true'

export function createEtcdClientCalls() {
  const active = new Set<ClientUnaryCall>()
  let closed = false

  return {
    track<Request, Response>(properties: CallProperties<Request, Response>): CallProperties<Request, Response> {
      if (closed) throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Coordinator has been shut down')
      const { call } = properties
      active.add(call)
      call.once('status', () => active.delete(call))
      if (properties.methodDefinition.path !== ETCD_WATCH_METHOD_PATH) return properties
      const metadata = properties.metadata.clone()
      metadata.set(ETCD_REQUIRE_LEADER_METADATA_KEY, ETCD_REQUIRE_LEADER_METADATA_VALUE)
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
