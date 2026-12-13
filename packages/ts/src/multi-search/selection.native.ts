import { pageOf, scoreKeywordPage } from '../core/keyword-score/native'
import type { NativeKeywordSearch } from '../core/partition/native-keywords'
import { buildMinHeap, candidateWorse, siftDown, type TopKCandidate } from '../core/partition/top-k-heap'

const mergedPage: typeof pageOf = (state, written, count, limit, components) => {
  if (limit === undefined || count <= limit) return pageOf(state, written, count, limit, components)
  if (limit <= 0) return []
  const resolver = state.docStore.resolver()
  const heap: TopKCandidate[] = []
  for (let at = 0; at < count; at++) {
    const internalId = written.ordinals[at]
    const externalId = resolver.toExternal(internalId)
    if (externalId === undefined) continue
    const candidate = { internalId, externalId, score: written.scores[at] }
    if (heap.length < limit) {
      heap.push(candidate)
      if (heap.length === limit) buildMinHeap(heap)
    } else if (candidateWorse(heap[0], candidate)) {
      heap[0] = candidate
      siftDown(heap, 0)
    }
  }
  for (let at = 0; at < heap.length; at++) {
    written.ordinals[at] = heap[at].internalId
    written.scores[at] = heap[at].score
  }
  return pageOf(state, written, heap.length, limit, components)
}

export const scoreMergedKeywords: NativeKeywordSearch = (state, params, phrases, fieldOrder) =>
  scoreKeywordPage(state, params, phrases, fieldOrder, mergedPage)
