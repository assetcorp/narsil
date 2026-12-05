import { prepareDatasetDocuments } from '@delali/narsil-example-shared/lib/dataset-documents'
import { describe, expect, it } from 'vitest'

describe('prepareDatasetDocuments', () => {
  it('keeps the first occurrence of a repeated ID', () => {
    const docs = [
      { id: 'a', title: 'first' },
      { id: 'b', title: 'other' },
      { id: 'a', title: 'repeat' },
    ]
    expect(prepareDatasetDocuments(docs)).toEqual([
      { id: 'a', title: 'first' },
      { id: 'b', title: 'other' },
    ])
  })

  it('stores numeric IDs under their string identifiers', () => {
    const docs = [{ id: 1 }, { id: '1' }, { id: 1 }]
    expect(prepareDatasetDocuments(docs)).toEqual([{ id: '1' }])
  })

  it('keeps every document without a usable ID', () => {
    const docs = [{ title: 'x' }, { title: 'y' }, { id: undefined, title: 'z' }]
    expect(prepareDatasetDocuments(docs)).toEqual(docs)
  })

  it('returns an equal list when IDs are already unique', () => {
    const docs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(prepareDatasetDocuments(docs)).toEqual(docs)
  })
})
