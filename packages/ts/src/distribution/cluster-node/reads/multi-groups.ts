import type { Candidate } from '../../../multi-search/rank'
import { add, sparseWeights } from '../../../multi-search/statistics'
import type { Target } from '../../../multi-search/targets'
import { DEFAULT_RANK_CONSTANT } from '../../../search/constants'
import type { ScoredDocument } from '../../../types/internal'
import type { MergeOptions } from '../../../types/multi-search'
import { FETCH_GROUP_DOCUMENT_IDS } from '../constants'
import { type Exchange, malformed, type Source } from './multi-exchange'

export async function weightMembers(
  io: Exchange,
  sources: Source[],
  target: Target,
  merge: MergeOptions,
  members: Candidate[],
  page: ScoredDocument[],
  semantic: boolean,
) {
  const known = new Map<string, number>()
  for (let i = 0; i < Math.min(sources[0].params.limit, page.length); i++) known.set(page[i].docId, i + 1)
  const ranks = members.map(row => known.get(row.id) ?? 0)
  const missing: number[] = []
  for (const [i, r] of ranks.entries()) if (!r) missing.push(i)
  for (let start = 0; start < missing.length; start += FETCH_GROUP_DOCUMENT_IDS) {
    const positions = missing.slice(start, start + FETCH_GROUP_DOCUMENT_IDS)
    const entries = positions.map(i => ({ docId: members[i].id, score: members[i].score, sortValues: null }))
    for (const i of positions) ranks[i] = 1
    for (const source of sources) {
      io.charge(entries.length)
      const { preceding } = await io.send(source, 'ranks', { mode: semantic ? 'vector' : 'fulltext', entries })
      if (!Array.isArray(preceding) || preceding.length !== entries.length) malformed()
      for (const [at, i] of positions.entries()) {
        const count: unknown = preceding[at]
        if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) malformed()
        ranks[i] = add(ranks[i], count)
      }
    }
  }
  const scores = sparseWeights(ranks, target.target.weight ?? 1, merge.k ?? DEFAULT_RANK_CONSTANT)
  for (const [at, row] of members.entries()) row.score = scores[at]
}
