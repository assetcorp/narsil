import type { AnyDocument } from '@delali/narsil'

export function prepareDatasetDocuments(rows: Record<string, unknown>[]): AnyDocument[] {
  const seen = new Set<string>()
  const documents: AnyDocument[] = []
  for (const row of rows) {
    const id = row.id
    if (id === undefined) {
      documents.push(row)
      continue
    }
    if (typeof id !== 'string' && !Number.isSafeInteger(id)) throw new Error('Invalid dataset document ID.')
    const key = String(id)
    if (seen.has(key)) continue
    seen.add(key)
    documents.push(typeof id === 'number' ? { ...row, id: key } : row)
  }
  if (documents.length === 0) throw new Error('The dataset contains no documents.')
  return documents
}
