import { createRequire } from 'node:module'
import { ErrorCodes, NarsilError } from '../../../errors'
import type { GrpcModule } from '../../transport/grpc/loader'

export async function loadEtcd3Module() {
  try {
    const etcd3Module = await import('etcd3')
    const requireFromEtcd = createRequire(createRequire(import.meta.url).resolve('etcd3'))
    return { etcd3Module, grpc: requireFromEtcd('@grpc/grpc-js') as GrpcModule }
  } catch (err) {
    throw new NarsilError(
      ErrorCodes.COORDINATOR_DEPENDENCY_MISSING,
      'The `etcd3` package is not installed. Install it with `pnpm add etcd3` (or the npm or yarn equivalent) to use createEtcdCoordinator.',
      { cause: err instanceof Error ? err.message : String(err) },
    )
  }
}
