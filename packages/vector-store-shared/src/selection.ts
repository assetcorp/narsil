import type { FilterExpression } from '@delali/narsil'
import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import { chunkIds } from './chunks'
import { LISTED_DOCUMENTS_PER_PAGE, MAX_RECORDS_PER_WRITE, WAIT_FOR_EVERY_COPY } from './constants'
import type { VectorStoreTarget } from './target'

async function removeChunk(target: VectorStoreTarget, indexName: string, ids: string[]): Promise<void> {
  const result = await target.removeBatch(indexName, ids, WAIT_FOR_EVERY_COPY)
  const refusal = result.failed.find(failure => failure.error.code !== ErrorCodes.DOC_NOT_FOUND)
  if (refusal === undefined) return
  throw new NarsilError(
    refusal.error.code,
    `Index "${indexName}" refused to remove document "${refusal.docId}": ${refusal.error.message}`,
    { ...refusal.error.details, id: refusal.docId },
  )
}

async function forEachMatchingPage(
  target: VectorStoreTarget,
  indexName: string,
  filters: FilterExpression,
  visit: (ids: string[]) => Promise<void> | void,
): Promise<void> {
  let cursor: string | undefined
  do {
    const page = await target.listDocuments(indexName, {
      filters,
      limit: LISTED_DOCUMENTS_PER_PAGE,
      document: false,
      ...(cursor === undefined ? {} : { cursor }),
    })
    await visit(page.documents.map(entry => entry.id))
    cursor = page.cursor ?? undefined
  } while (cursor !== undefined)
}

export async function removeIds(
  target: VectorStoreTarget,
  indexName: string,
  ids: readonly string[],
  maxRequestBytes: number,
): Promise<void> {
  for (const chunk of chunkIds(ids, maxRequestBytes)) await removeChunk(target, indexName, chunk)
}

export async function removeMatching(
  target: VectorStoreTarget,
  indexName: string,
  filters: FilterExpression,
  maxRequestBytes: number,
): Promise<void> {
  await forEachMatchingPage(target, indexName, filters, ids => removeIds(target, indexName, ids, maxRequestBytes))
}

export async function idsMatching(
  target: VectorStoreTarget,
  indexName: string,
  filters: FilterExpression,
): Promise<string[]> {
  const matched: string[] = []
  await forEachMatchingPage(target, indexName, filters, ids => {
    matched.push(...ids)
    if (matched.length <= MAX_RECORDS_PER_WRITE) return
    throw new NarsilError(
      ErrorCodes.CONFIG_INVALID,
      `The filter matches more than ${MAX_RECORDS_PER_WRITE} documents of index "${indexName}", while one call changes at most ${MAX_RECORDS_PER_WRITE}, so narrow the filter`,
      { indexName, limit: MAX_RECORDS_PER_WRITE },
    )
  })
  return matched
}
