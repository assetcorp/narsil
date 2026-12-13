import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Narsil } from '../../../../ts/src/types/engine'
import { fetchPinnedDataset } from '../../dataset/fetch'
import { type ConformanceDataset, loadDataset } from '../../dataset/load'
import { readPin } from '../../dataset/pin'
import { type CosineScan, cosineScan, recallAgainst } from '../../independent/neighbours'
import {
  EXACT_NEIGHBOURS,
  FIELD_THAT_NO_DOCUMENT_HOLDS,
  FIELDLESS_GROUP_MAX_PER_GROUP,
  GROUP_FIELDS,
  GROUP_LIMIT,
  GROUP_MAX_PER_GROUP,
  INDEX_NAME,
  RECALL_FLOORS,
  SCORE_RELATIVE_TOLERANCE,
  SIMILARITY_TOLERANCE,
  TEXT_RESULT_LIMIT,
  TEXT_THAT_NO_DOCUMENT_HOLDS,
} from '../../searches/constants'
import { type ExpectedSearches, fieldlessGroupCases, readExpectedSearches } from '../../searches/expected'
import { groupedHits, openReferenceIndex, textHits, vectorHitIds } from '../../searches/reference-index'

const SETUP_TIMEOUT_MS = 900_000

let expected: ExpectedSearches
let dataset: ConformanceDataset
let scan: CosineScan
let reference: Narsil | undefined

function referenceIndex(): Narsil {
  if (reference === undefined) throw new Error('the reference index failed to open')
  return reference
}

function closeTo(actual: number, wanted: number): boolean {
  return Math.abs(actual - wanted) <= SCORE_RELATIVE_TOLERANCE * Math.max(1, Math.abs(wanted))
}

beforeAll(async () => {
  expected = await readExpectedSearches()
  dataset = await loadDataset(await fetchPinnedDataset())
  scan = cosineScan(dataset.vectors)
  reference = await openReferenceIndex(dataset)
}, SETUP_TIMEOUT_MS)

afterAll(async () => {
  await reference?.shutdown()
})

describe('the committed searches over the pinned dataset', () => {
  it('pin the dataset that the suite fetches and cover every query in it', async () => {
    expect(expected.dataset).toEqual(await readPin())
    expect(expected.vector.floors).toEqual(RECALL_FLOORS)
    expect(expected.text.queries.map(query => [query.id, query.text])).toEqual(
      dataset.queries.textQueries.map(query => [query.id, query.text]),
    )
    expect(expected.vector.queries.map(query => [query.id, query.text])).toEqual(
      dataset.queries.vectorQueries.map(query => [query.id, query.text]),
    )
  })

  it('list exactly the nearest neighbours that a brute-force cosine scan finds', () => {
    dataset.queries.vectorQueries.forEach((query, at) => {
      const committed = expected.vector.queries[at].neighbours
      expect(committed).toHaveLength(EXACT_NEIGHBOURS)
      expect(new Set(committed.map(neighbour => neighbour.id)).size).toBe(EXACT_NEIGHBOURS)
      const similarities = scan.similaritiesTo(query.vector)
      for (const neighbour of committed) {
        expect(Math.abs(similarities[scan.rowOf(neighbour.id)] - neighbour.similarity)).toBeLessThanOrEqual(
          SIMILARITY_TOLERANCE,
        )
      }
      const cutoff = committed[EXACT_NEIGHBOURS - 1].similarity + SIMILARITY_TOLERANCE
      committed.slice(1).forEach((neighbour, at) => {
        expect(neighbour.similarity).toBeLessThanOrEqual(committed[at].similarity)
      })
      const listed = new Set(committed.map(neighbour => neighbour.id))
      const missing = dataset.vectors.ids.filter((id, row) => similarities[row] > cutoff && !listed.has(id))
      expect(missing, `query ${query.id}`).toEqual([])
    })
  })
})

describe('the reference over the pinned dataset', () => {
  it('returns the committed text results in the committed order', async () => {
    for (const query of expected.text.queries) {
      const engine = referenceIndex()
      const single = await textHits(engine, query.text, TEXT_RESULT_LIMIT)
      const options = { limit: TEXT_RESULT_LIMIT, includeScores: true }
      const searches = [{ index: INDEX_NAME, query: { term: query.text } }]
      const independent = await engine.multiQuery({
        searches: [{ index: INDEX_NAME, query: { term: query.text, ...options } }],
      })
      const item = independent.results[0]
      if ('error' in item) throw new Error(item.error.message)
      const merged = await engine.multiQuery({ mode: 'merged', searches, merge: options })
      for (const hits of [single, item.result.hits, merged.hits]) {
        expect(
          hits.map(hit => hit.id),
          `query ${query.id}`,
        ).toEqual(query.hits.map(hit => hit.id))
        hits.forEach((hit, rank) => {
          expect(
            hit.score !== undefined && closeTo(hit.score, query.hits[rank].score),
            `query ${query.id} at rank ${rank + 1}`,
          ).toBe(true)
        })
      }
    }
  })

  it('returns the committed groups, with null for the grouping field that no document holds', async () => {
    const titleOf = new Map(dataset.documents.map(document => [document.id, document.title]))
    expect(expected.grouped.queries.map(query => [query.id, query.text])).toEqual(
      dataset.queries.textQueries.map(query => [query.id, query.text]),
    )
    for (const query of expected.grouped.queries) {
      expect(query.groups.length, `query ${query.id}`).toBeGreaterThan(0)
      expect(query.groups.length, `query ${query.id}`).toBeLessThanOrEqual(GROUP_LIMIT)
      for (const group of query.groups) {
        expect(Object.keys(group.values).sort(), `query ${query.id}`).toEqual([...GROUP_FIELDS].sort())
        expect(group.values[FIELD_THAT_NO_DOCUMENT_HOLDS], `query ${query.id}`).toBeNull()
        expect(group.ids.length, `query ${query.id}`).toBeGreaterThan(0)
        expect(group.ids.length, `query ${query.id}`).toBeLessThanOrEqual(GROUP_MAX_PER_GROUP)
        for (const id of group.ids) expect(titleOf.get(id), `query ${query.id} hit ${id}`).toBe(group.values.title)
      }
      expect(await groupedHits(referenceIndex(), query.text), `query ${query.id}`).toEqual(query.groups)
      const page = await referenceIndex().multiQuery({
        mode: 'merged',
        searches: [{ index: INDEX_NAME, query: { term: query.text, document: false } }],
        merge: { limit: 0, group: { fields: [...GROUP_FIELDS], limit: GROUP_LIMIT, maxPerGroup: GROUP_MAX_PER_GROUP } },
      })
      expect(page.hits).toEqual([])
      expect(page.cursor).toBeUndefined()
      expect(page.groups?.map(group => ({ values: group.values, ids: group.hits.map(hit => hit.id) }))).toEqual(
        query.groups,
      )
    }
  })

  it('returns one group of the top hits, or no group at all, for a query that groups by no field', async () => {
    const cases = expected.grouped.withoutFields
    expect(cases.map(entry => ({ id: entry.id, text: entry.text, group: entry.group }))).toEqual(
      fieldlessGroupCases(dataset.queries.textQueries[0]),
    )
    const [oneGroup, limitZero, noHits] = cases
    const topHits = expected.text.queries[0].hits.slice(0, FIELDLESS_GROUP_MAX_PER_GROUP).map(hit => hit.id)
    expect(oneGroup.text).toBe(expected.text.queries[0].text)
    expect(oneGroup.groups).toEqual([{ values: {}, ids: topHits }])
    expect(limitZero.groups).toEqual([])
    const holdsText = (document: { title: string; summary: string }) =>
      `${document.title} ${document.summary}`.toLowerCase().includes(TEXT_THAT_NO_DOCUMENT_HOLDS)
    expect(dataset.documents.some(holdsText)).toBe(false)
    expect(noHits.groups).toEqual([])
    for (const fieldless of cases) {
      expect(await groupedHits(referenceIndex(), fieldless.text, fieldless.group), fieldless.id).toEqual(
        fieldless.groups,
      )
    }
  })

  it.each(RECALL_FLOORS)('reaches recall@$k of at least $floor at the default search settings', async ({
    k,
    floor,
  }) => {
    let total = 0
    for (const [at, query] of dataset.queries.vectorQueries.entries()) {
      const similarities = scan.similaritiesTo(query.vector)
      const returned = await vectorHitIds(referenceIndex(), query.vector, k)
      total += recallAgainst(
        returned,
        expected.vector.queries[at].neighbours,
        k,
        id => similarities[scan.rowOf(id)],
        SIMILARITY_TOLERANCE,
      )
    }
    expect(total / dataset.queries.vectorQueries.length).toBeGreaterThanOrEqual(floor)
  })
})
