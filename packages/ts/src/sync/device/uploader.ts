import { RETRY_MAX_DELAY_MS, UPLOAD_BATCH_WRITES, UPLOAD_RETRY_DELAY_MS } from './constants'
import { backoffDelayMs, type DeviceContext } from './context'
import type { Progress } from './progress'
import type { Session, SessionState } from './session'
import type { DevicePosition, QueuedWrite, UploadOutcome } from './types'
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

  function receivedPosition(): DevicePosition | null {
    const position = progress.position()
    return position === null ? null : { epoch: position.epoch, seqNos: [...progress.received()] }
  }

  async function refuse(
    write: QueuedWrite,
    outcome: RefusedOutcome,
    requestedAt: DevicePosition | null,
  ): Promise<void> {
    let serverDocument = outcome.serverDocument
    if (serverDocument === undefined) {
      const options = await context.requestOptions()
      requestedAt = receivedPosition()
      serverDocument = (await client.get(indexName, write.documentId, { ...options, vectors: true })) ?? null
    }
    let caughtUp = false
    for (;;) {
      const result = await progress.settleRefused(write, serverDocument, requestedAt, caughtUp)
      if (result !== null) {
        try {
          context.options.onRefusedWrite?.({ write, error: outcome.error, serverDocument: result.serverDocument })
        } catch (error) {
          context.report(error)
        }
        return
      }
      caughtUp = await session.catchUp()
      if (!caughtUp) return
    }
  }

  async function settle(
    batch: readonly QueuedWrite[],
    result: UploadBatch,
    requestedAt: DevicePosition | null,
  ): Promise<unknown> {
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
        await refuse(write, outcome, requestedAt)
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
      const requestedAt = upload === undefined ? null : receivedPosition()
      const result =
        upload === undefined
          ? await sendThroughServer(client, indexName, batch, context.requestOptions)
          : await sendThroughBackend(upload, batch)
      const failure = await settle(batch, result, requestedAt)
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
