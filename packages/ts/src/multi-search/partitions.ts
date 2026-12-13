import { scoreMergedKeywords } from '#platform/multi-search-core'
import { computeOrdinalLayout, scoreFulltext, scoreSegments } from '#platform/multi-search-host'
import type { PartitionIndex } from '../core/partition'
import type { PartitionReadState } from '../core/partition/read-state'
import type { PartitionSource } from '../partitioning/partition-selection'
import type { InternalSearchParams } from '../types/internal'

export function mergedPartitions(source: PartitionSource, fields?: ReadonlyMap<string, string>): PartitionSource {
  function score(state: PartitionReadState, params: InternalSearchParams) {
    const local = state.fieldNameTable.names
    const order = fields ? local.map(field => fields.get(field) ?? field) : local
    return scoreFulltext(state, params, order, scoreMergedKeywords)
  }

  function view(partition: PartitionIndex): PartitionIndex {
    function searchFulltext(params: InternalSearchParams) {
      const states = partition.readStates()
      if (states.length === 1) return score(states[0], params)
      return scoreSegments(states, computeOrdinalLayout(states), params, score)
    }
    return Object.create(partition, { searchFulltext: { value: searchFulltext } })
  }

  return {
    getAllPartitions: () => source.getAllPartitions().map(view),
    partitionAt(id) {
      const partition = source.partitionAt(id)
      return partition && view(partition)
    },
  }
}
