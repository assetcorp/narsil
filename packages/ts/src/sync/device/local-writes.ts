import { getNestedValue } from '../../core/partition/utils'
import { ErrorCodes, isNarsilError } from '../../errors'
import { extractVectorFieldsFromSchema } from '../../schema/validator/schema'
import { requireLoadedMessagePack } from '../../serialization/msgpack-code'
import type { AnyDocument } from '../../types/schema'
import type { DeviceSyncEngine, KeptEntry, QueuedWrite } from './types'

const NO_VECTOR_FIELDS: ReadonlySet<string> = new Set()

async function vectorFieldPathsOf(engine: DeviceSyncEngine, indexName: string): Promise<ReadonlySet<string>> {
  if (!(await holdsIndex(engine, indexName))) return NO_VECTOR_FIELDS
  return new Set(extractVectorFieldsFromSchema((await engine.getStats(indexName)).schema).keys())
}

function decodedDocument(bytes: Uint8Array, vectorFieldPaths: ReadonlySet<string>): Record<string, unknown> {
  const code = requireLoadedMessagePack()
  const document = code.decode(bytes) as Record<string, unknown>
  code.restoreVectorFields(document, vectorFieldPaths)
  return document
}

export async function documentOfEntry(
  engine: DeviceSyncEngine,
  indexName: string,
  bytes: Uint8Array,
): Promise<AnyDocument> {
  return decodedDocument(bytes, await vectorFieldPathsOf(engine, indexName)) as AnyDocument
}

export async function portableCopyOf(
  engine: DeviceSyncEngine,
  indexName: string,
  document: AnyDocument,
): Promise<AnyDocument> {
  const code = requireLoadedMessagePack()
  const vectorFieldPaths = await vectorFieldPathsOf(engine, indexName)
  const copy = decodedDocument(code.encodeDocument(document), vectorFieldPaths)
  for (const fieldPath of vectorFieldPaths) {
    const vector = getNestedValue(copy, fieldPath)
    if (vector instanceof Float32Array) code.setNestedValue(copy, fieldPath, Array.from(vector))
  }
  return copy as AnyDocument
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false
  for (let at = 0; at < left.byteLength; at++) {
    if (left[at] !== right[at]) return false
  }
  return true
}

export async function holdsIndex(engine: DeviceSyncEngine, indexName: string): Promise<boolean> {
  return (await engine.listIndexes()).some(index => index.name === indexName)
}

export async function putLocally(
  engine: DeviceSyncEngine,
  indexName: string,
  documentId: string,
  document: AnyDocument,
): Promise<void> {
  if (await engine.has(indexName, documentId)) {
    await engine.update(indexName, documentId, document)
  } else {
    await engine.insert(indexName, document, documentId)
  }
}

export async function removeLocally(engine: DeviceSyncEngine, indexName: string, documentId: string): Promise<void> {
  try {
    await engine.remove(indexName, documentId)
  } catch (error) {
    if (!isNarsilError(error) || error.code !== ErrorCodes.DOC_NOT_FOUND) throw error
  }
}

async function holdsSameDocument(
  engine: DeviceSyncEngine,
  indexName: string,
  documentId: string,
  encoded: Uint8Array | null,
): Promise<boolean> {
  const held = await engine.get(indexName, documentId, { document: { vectors: true } })
  if (encoded === null || held === undefined) return encoded === null && held === undefined
  return bytesEqual(requireLoadedMessagePack().encodeDocument(held), encoded)
}

export async function applyEntryLocally(engine: DeviceSyncEngine, indexName: string, entry: KeptEntry): Promise<void> {
  if (await holdsSameDocument(engine, indexName, entry.documentId, entry.document)) return
  if (entry.document === null) {
    await removeLocally(engine, indexName, entry.documentId)
  } else {
    await putLocally(engine, indexName, entry.documentId, await documentOfEntry(engine, indexName, entry.document))
  }
}

export async function applyWriteLocally(
  engine: DeviceSyncEngine,
  indexName: string,
  write: QueuedWrite,
): Promise<void> {
  if (write.document === null) {
    await removeLocally(engine, indexName, write.documentId)
    return
  }
  const encoded = requireLoadedMessagePack().encodeDocument(write.document)
  if (await holdsSameDocument(engine, indexName, write.documentId, encoded)) return
  await putLocally(engine, indexName, write.documentId, write.document)
}

export function newestByDocument(entries: Iterable<KeptEntry>): Map<string, KeptEntry> {
  const newest = new Map<string, KeptEntry>()
  for (const entry of entries) {
    const previous = newest.get(entry.documentId)
    if (previous !== undefined && previous.seqNo >= entry.seqNo) continue
    newest.delete(entry.documentId)
    newest.set(entry.documentId, entry)
  }
  return newest
}
