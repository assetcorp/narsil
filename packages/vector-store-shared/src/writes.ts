import type { BatchResult } from '@delali/narsil'
import { ErrorCodes, isNarsilError, NarsilError } from '@delali/narsil/client'
import { chunkIds, chunkRecords } from './chunks'
import { UNRESTORED_IDS_REPORTED, WAIT_FOR_EVERY_COPY } from './constants'
import type { IndexLayout } from './layout'
import { storedDocument, type VectorRecord } from './records'
import { sameRecord } from './same-record'
import { readStoredRecords } from './stored'
import type { VectorStoreTarget } from './target'

export interface WritePlan {
  readonly records: readonly VectorRecord[]
  readonly removals?: readonly string[]
  readonly stored?: ReadonlyMap<string, VectorRecord>
}

type StepKind = 'remove' | 'replace' | 'add'

interface Step {
  readonly kind: StepKind
  ids: readonly string[]
}

interface Refusal {
  readonly docId: string
  readonly error: NarsilError
}

class RefusedWrite extends Error {
  readonly refusals: readonly Refusal[]

  constructor(refusals: readonly Refusal[]) {
    super('Narsil refused part of a write')
    this.refusals = refusals
  }
}

function refusalsOf(result: BatchResult, tolerated: string | null): Refusal[] {
  return result.failed.filter(failure => failure.error.code !== tolerated)
}

class UndoableWrite {
  readonly #target: VectorStoreTarget
  readonly #layout: IndexLayout
  readonly #maxRequestBytes: number
  readonly #stored: ReadonlyMap<string, VectorRecord>
  readonly #written = new Map<string, VectorRecord>()
  readonly #steps: Step[] = []

  constructor(
    target: VectorStoreTarget,
    layout: IndexLayout,
    maxRequestBytes: number,
    stored: ReadonlyMap<string, VectorRecord>,
  ) {
    this.#target = target
    this.#layout = layout
    this.#maxRequestBytes = maxRequestBytes
    this.#stored = stored
  }

  async apply(records: readonly VectorRecord[], removals: readonly string[]): Promise<void> {
    const index = this.#layout.indexName
    for (const ids of chunkIds(
      removals.filter(id => this.#stored.has(id)),
      this.#maxRequestBytes,
    )) {
      await this.#send('remove', ids, ErrorCodes.DOC_NOT_FOUND, () =>
        this.#target.removeBatch(index, ids, WAIT_FOR_EVERY_COPY),
      )
    }
    for (const record of records) this.#written.set(record.id, record)
    const replaced = records.filter(record => this.#stored.has(record.id))
    for (const chunk of chunkRecords(replaced, this.#maxRequestBytes)) {
      await this.#send(
        'replace',
        chunk.map(record => record.id),
        null,
        () => this.#target.updateBatch(index, chunk.map(this.#update), WAIT_FOR_EVERY_COPY),
      )
    }
    const added = records.filter(record => !this.#stored.has(record.id))
    for (const chunk of chunkRecords(added, this.#maxRequestBytes)) {
      await this.#send(
        'add',
        chunk.map(record => record.id),
        null,
        () => this.#target.insertBatch(index, chunk.map(this.#document), WAIT_FOR_EVERY_COPY),
      )
    }
  }

  async undo(): Promise<string[]> {
    const unrestored: string[] = []
    for (const step of [...this.#steps].reverse()) {
      if (step.ids.length === 0) continue
      if (step.kind === 'remove') {
        await this.#restore(step.ids, false, unrestored)
        continue
      }
      const ours = await this.#stillHoldingThisWrite(step.ids, unrestored)
      if (step.kind === 'add') await this.#undoAdd(ours, unrestored)
      else await this.#restore(ours, true, unrestored)
    }
    return unrestored
  }

  readonly #document = (record: VectorRecord) => storedDocument(this.#layout, record)

  readonly #update = (record: VectorRecord) => ({ docId: record.id, document: this.#document(record) })

  async #send(
    kind: StepKind,
    ids: readonly string[],
    tolerated: string | null,
    call: () => Promise<BatchResult>,
  ): Promise<void> {
    const step: Step = { kind, ids }
    this.#steps.push(step)
    const result = await call()
    step.ids = result.succeeded
    const refusals = refusalsOf(result, tolerated)
    if (refusals.length > 0) throw new RefusedWrite(refusals)
  }

  async #stillHoldingThisWrite(ids: readonly string[], unrestored: string[]): Promise<string[]> {
    let current: Map<string, VectorRecord>
    try {
      current = await readStoredRecords(this.#target, this.#layout, ids, this.#maxRequestBytes)
    } catch {
      unrestored.push(...ids)
      return []
    }
    return ids.filter(id => {
      const now = current.get(id)
      const written = this.#written.get(id)
      return now !== undefined && written !== undefined && sameRecord(now, written)
    })
  }

  async #undoAdd(ids: readonly string[], unrestored: string[]): Promise<void> {
    for (const chunk of chunkIds(ids, this.#maxRequestBytes)) {
      try {
        const result = await this.#target.removeBatch(this.#layout.indexName, chunk, WAIT_FOR_EVERY_COPY)
        for (const refusal of refusalsOf(result, ErrorCodes.DOC_NOT_FOUND)) unrestored.push(refusal.docId)
      } catch {
        unrestored.push(...chunk)
      }
    }
  }

  async #restore(ids: readonly string[], replaced: boolean, unrestored: string[]): Promise<void> {
    const records: VectorRecord[] = []
    for (const id of ids) {
      const record = this.#stored.get(id)
      if (record === undefined) unrestored.push(id)
      else records.push(record)
    }
    for (const chunk of chunkRecords(records, this.#maxRequestBytes)) {
      try {
        const missing = replaced ? await this.#replaceBack(chunk, unrestored) : chunk
        if (missing.length === 0) continue
        const result = await this.#target.insertBatch(
          this.#layout.indexName,
          missing.map(this.#document),
          WAIT_FOR_EVERY_COPY,
        )
        for (const refusal of refusalsOf(result, ErrorCodes.DOC_ALREADY_EXISTS)) unrestored.push(refusal.docId)
      } catch {
        unrestored.push(...chunk.map(record => record.id))
      }
    }
  }

  async #replaceBack(chunk: readonly VectorRecord[], unrestored: string[]): Promise<VectorRecord[]> {
    const result = await this.#target.updateBatch(this.#layout.indexName, chunk.map(this.#update), WAIT_FOR_EVERY_COPY)
    const missing = new Set<string>()
    for (const refusal of result.failed) {
      if (refusal.error.code === ErrorCodes.DOC_NOT_FOUND) missing.add(refusal.docId)
      else unrestored.push(refusal.docId)
    }
    return chunk.filter(record => missing.has(record.id))
  }
}

function undoneError(layout: IndexLayout, cause: unknown): unknown {
  if (!(cause instanceof RefusedWrite)) return cause
  const [first] = cause.refusals
  if (first === undefined) return cause
  return new NarsilError(
    first.error.code,
    `Index "${layout.indexName}" refused document "${first.docId}": ${first.error.message}. The vector store undid the rest of the write, so the index holds no part of this call`,
    { ...first.error.details, id: first.docId, refused: cause.refusals.length },
  )
}

function unrestoredError(layout: IndexLayout, cause: unknown, unrestored: readonly string[]): Error {
  const undone = undoneError(layout, cause)
  const reported = unrestored.slice(0, UNRESTORED_IDS_REPORTED)
  const message = `${undone instanceof Error ? undone.message : String(undone)}. The vector store couldn't undo the write for ${unrestored.length} documents of index "${layout.indexName}", so those documents can hold the new values: ${reported.join(', ')}`
  if (isNarsilError(undone)) {
    return new NarsilError(undone.code, message, {
      ...undone.details,
      unrestored: reported,
      unrestoredCount: unrestored.length,
    })
  }
  return new AggregateError([undone], message)
}

export async function applyWrite(
  target: VectorStoreTarget,
  layout: IndexLayout,
  plan: WritePlan,
  maxRequestBytes: number,
): Promise<void> {
  const recordIds = new Set(plan.records.map(record => record.id))
  const removals = (plan.removals ?? []).filter(id => !recordIds.has(id))
  const stored = plan.stored ?? (await readStoredRecords(target, layout, [...recordIds, ...removals], maxRequestBytes))
  const write = new UndoableWrite(target, layout, maxRequestBytes, stored)
  try {
    await write.apply(plan.records, removals)
  } catch (error) {
    const unrestored = await write.undo()
    if (unrestored.length > 0) throw unrestoredError(layout, error, unrestored)
    throw undoneError(layout, error)
  }
}
