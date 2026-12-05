import type { IndexStats } from '@delali/narsil'
import { useEffect, useMemo, useState } from 'react'
import { flattenSchemaLeaves } from '../lib/field-filters'
import type { LoadedIndex } from '../types'

export interface MapIndex extends LoadedIndex {
  geoField: string
  labelField: string | null
}

export type ReadStats = (name: string, signal: AbortSignal) => Promise<IndexStats>

export function useMapIndexes(indexes: LoadedIndex[], readStats: ReadStats): MapIndex[] {
  const [available, setAvailable] = useState<MapIndex[]>([])

  useEffect(() => {
    const controller = new AbortController()
    const candidates = indexes.filter(index => index.documentCount > 0)
    const reads = candidates.map(async (index): Promise<MapIndex | null> => {
      const { schema } = await readStats(index.name, controller.signal)
      const leaves = flattenSchemaLeaves(schema)
      const geoField = leaves.find(leaf => leaf.type === 'geopoint')?.path
      if (!geoField) return null
      const labelField = ['name', 'title'].find(path => leaves.some(leaf => leaf.path === path)) ?? null
      return { ...index, geoField, labelField }
    })
    Promise.allSettled(reads).then(results => {
      if (controller.signal.aborted) return
      setAvailable(results.flatMap(result => (result.status === 'fulfilled' && result.value ? [result.value] : [])))
    })
    return () => controller.abort()
  }, [indexes, readStats])

  return useMemo(
    () => available.filter(found => indexes.some(index => index.name === found.name && index.documentCount > 0)),
    [available, indexes],
  )
}
