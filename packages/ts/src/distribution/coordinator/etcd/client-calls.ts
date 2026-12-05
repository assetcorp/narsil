import type { CallProperties, ChannelInterface, ClientOptions, ClientUnaryCall } from '@grpc/grpc-js'
import { ErrorCodes, NarsilError } from '../../../errors'
import type { GrpcModule } from '../../transport/grpc/loader'
import { type PeerDialing, PeerDials } from '../../transport/grpc/peer-dials'
import type { EtcdAuthentication } from './authentication'
import { EtcdProxyConnections } from './proxy-connections'

const ETCD_WATCH_METHOD_PATH = '/etcdserverpb.Watch/Watch'
const ETCD_REQUIRE_LEADER_METADATA_KEY = 'hasleader'
const ETCD_REQUIRE_LEADER_METADATA_VALUE = 'true'

export function createEtcdClientCalls(grpc: GrpcModule) {
  const active = new Set<ClientUnaryCall>()
  const channels = new Set<ChannelInterface>()
  const peers = new Map<string, PeerDialing>()
  const proxied = new Set<ChannelInterface>()
  let proxies: EtcdProxyConnections | undefined
  let dials: PeerDials | undefined
  let closed = false

  function assertOpen(): void {
    if (closed) throw new NarsilError(ErrorCodes.CONFIG_INVALID, 'Coordinator has been shut down')
  }

  class EtcdChannel extends grpc.Channel {
    override close(): void {
      proxied.delete(this)
      if (channels.delete(this)) super.close()
    }

    override getConnectivityState(tryToConnect: boolean) {
      if (tryToConnect && proxied.has(this) && proxies !== undefined) {
        return proxies.connect(() => super.getConnectivityState(true))
      }
      return super.getConnectivityState(tryToConnect && channels.has(this))
    }
  }

  const channelFactoryOverride: NonNullable<ClientOptions['channelFactoryOverride']> = (
    target,
    credentials,
    options,
  ) => {
    assertOpen()
    let peer = peers.get(target)
    if (peer === undefined) {
      dials ??= new PeerDials(grpc)
      peer = dials.forPeer(target)
      peers.set(target, peer)
    }
    const channel = new EtcdChannel(peer.target, credentials, { ...options, ...peer.options })
    channels.add(channel)
    if (channel.getTarget() !== peer.target) {
      proxies ??= new EtcdProxyConnections()
      proxied.add(channel)
    }
    return channel
  }

  return {
    assertOpen,
    channelFactoryOverride,
    track<Request, Response>(
      properties: CallProperties<Request, Response>,
      auth?: EtcdAuthentication,
    ): CallProperties<Request, Response> {
      assertOpen()
      if (
        proxied.has(properties.channel) &&
        properties.channel.getConnectivityState(false) === grpc.connectivityState.IDLE
      ) {
        properties.channel.getConnectivityState(true)
      }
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
      for (const peer of peers.values()) peer.claimed()
      peers.clear()
      const cancelled = [...active].map(
        call =>
          new Promise<void>(resolve => {
            call.once('status', () => resolve())
            call.cancel()
          }),
      )
      for (const channel of channels) channel.close()
      await Promise.all([...cancelled, dials?.shutdown(), proxies?.close()])
    },
  }
}
