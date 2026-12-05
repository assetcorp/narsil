import { RETRY_MAX_DELAY_MS, UPLOAD_BATCH_WRITES, UPLOAD_RETRY_DELAY_MS } from './constants'
import { backoffDelayMs, type DeviceContext } from './context'
import type { Progress } from './progress'
import type { Session, SessionState } from './session'
import type { QueuedWrite, UploadOutcome } from './types'
import { sendThroughBackend, sendThroughServer, type UploadBatch } from './upload'

export interface Uploader {
  kick(): void
  idle(): Promise<void>
}

type RefusedOutcome = Extract<UploadOutcome, { accepted: false }>

export function createUploader(
  context: DeviceContext,
  progress: Progress,
  session: Session,
  state: SessionState,
): Uploader {
  const { indexName, queue, client } = context
  let running: Promise<void> | null = null
  let again = false

  async function refuse(write: QueuedWrite, outcome: RefusedOutcome): Promise<void> {
    let serverDocument = outcome.serverDocument
    if (serverDocument === undefined) {
      const options = await context.requestOptions()
      serverDocument = (await client.get(indexName, write.documentId, { ...options, vectors: true })) ?? null
    }
    let confirmedSnapshot: number | undefined
    for (;;) {
      const result = await progress.settleRefused(write, serverDocument, confirmedSnapshot)
      if ('serverDocument' in result) {
        try {
          context.options.onRefusedWrite?.({ write, error: outcome.error, serverDocument: result.serverDocument })
        } catch (error) {
          context.report(error)
        }
        return
      }
      if (!(await session.catchUp())) return
      confirmedSnapshot = result.catchUpFrom
    }
  }

  async function settle(batch: readonly QueuedWrite[], result: UploadBatch): Promise<unknown> {
    let failure = result.failure
    for (let at = 0; at < result.outcomes.length; at++) {
      const write = batch[at]
      const outcome = result.outcomes[at]
      if (write === undefined || outcome === undefined) break
      if (outcome.accepted) {
        const covered = queue.coveredBy(write)
        queue.markUploaded(covered)
        state.pendingHold.push(...covered)
        continue
      }
      try {
        await refuse(write, outcome)
      } catch (error) {
        failure ??= error
        break
      }
    }
    return failure
  }

  async function drain(): Promise<void> {
    let failures = 0
    while (!context.stopped()) {
      again = false
      const batch = queue.latestAwaitingUpload().slice(0, UPLOAD_BATCH_WRITES)
      if (batch.length === 0) return
      const upload = context.options.upload
      const failure = await progress.withUploads(batch, async () => {
        if (context.stopped()) return null
        const result =
          upload === undefined
            ? await sendThroughServer(client, indexName, batch, context.requestOptions)
            : await sendThroughBackend(upload, batch)
        return settle(batch, result)
      })
      session.startHold()
      context.changes.notify()
      if (failure === null || failure === undefined) {
        failures = 0
        continue
      }
      if (context.stopped()) return
      context.report(failure)
      await context.pause(backoffDelayMs(failures, UPLOAD_RETRY_DELAY_MS, RETRY_MAX_DELAY_MS))
      failures += 1
    }
  }

  function kick(): void {
    if (context.stopped()) return
    if (running !== null) {
      again = true
      return
    }
    running = drain()
      .catch(context.report)
      .finally(() => {
        running = null
        if (again) kick()
      })
  }

  return {
    kick,
    idle: () => running ?? Promise.resolve(),
  }
}
