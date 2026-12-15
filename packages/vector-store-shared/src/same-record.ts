import { isPlainRecord } from './plain-record'
import type { VectorRecord } from './records'

function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(',')}]`
  if (isPlainRecord(value)) {
    const entries = Object.keys(value)
      .filter(key => value[key] !== undefined)
      .sort()
      .map(key => `${JSON.stringify(key)}:${sortedJson(value[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export function sameRecord(left: VectorRecord, right: VectorRecord): boolean {
  if (left.vector.length !== right.vector.length) return false
  for (let at = 0; at < left.vector.length; at++) {
    if (Math.fround(left.vector[at] ?? Number.NaN) !== Math.fround(right.vector[at] ?? Number.NaN)) return false
  }
  return sortedJson(left.fields) === sortedJson(right.fields)
}
