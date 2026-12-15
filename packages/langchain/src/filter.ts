import type { FieldFilter, FilterExpression } from '@delali/narsil'
import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import { isPlainRecord, METADATA_FIELD } from '@delali/narsil-vector-store-shared'
import { MAX_FILTER_NESTING } from './constants'

/**
 * The filter that {@link NarsilVectorStore} accepts: a Narsil filter
 * expression whose field names are keys of each document's metadata, such as
 * `{ fields: { source: { eq: 'handbook.pdf' } } }`. Use dots to reach a nested
 * key, as in `author.name`.
 *
 * @public
 */
export type NarsilMetadataFilter = FilterExpression

const EXPRESSION_KEYS: ReadonlySet<string> = new Set(['fields', 'and', 'or', 'not'])

function invalid(message: string): never {
  throw new NarsilError(ErrorCodes.SEARCH_INVALID_FILTER, message)
}

function fieldTest(path: string, test: unknown): FieldFilter {
  if (!isPlainRecord(test)) invalid(`Metadata key "${path}" in a filter takes an object of tests, such as { eq: 'x' }`)
  const defined: Record<string, unknown> = {}
  for (const [operator, operand] of Object.entries(test)) {
    if (operand !== undefined) defined[operator] = operand
  }
  if (Object.keys(defined).length === 0) {
    invalid(`Metadata key "${path}" in a filter holds no test with a value, so it would match every document`)
  }
  return defined as FieldFilter
}

function branchesOf(value: unknown, key: string, depth: number): FilterExpression[] {
  if (!Array.isArray(value)) invalid(`"${key}" in a filter takes a list of filter expressions`)
  return value.map(branch => metadataExpression(branch, depth + 1))
}

function metadataExpression(expression: unknown, depth: number): FilterExpression {
  if (depth > MAX_FILTER_NESTING) invalid(`A filter nests at most ${MAX_FILTER_NESTING} levels deep`)
  if (!isPlainRecord(expression)) invalid('A filter expression has to be a plain object')
  const prefixed: FilterExpression = {}
  for (const [key, value] of Object.entries(expression)) {
    if (!EXPRESSION_KEYS.has(key)) {
      invalid(`A filter expression takes "fields", "and", "or", and "not", and "${key}" is none of them`)
    }
    if (value === undefined) continue
    if (key === 'fields') {
      if (!isPlainRecord(value)) invalid('"fields" in a filter maps each metadata key to its tests')
      const fields: Record<string, FieldFilter> = {}
      for (const [path, test] of Object.entries(value)) fields[`${METADATA_FIELD}.${path}`] = fieldTest(path, test)
      prefixed.fields = fields
    } else if (key === 'and') {
      prefixed.and = branchesOf(value, key, depth)
    } else if (key === 'or') {
      prefixed.or = branchesOf(value, key, depth)
    } else {
      prefixed.not = metadataExpression(value, depth + 1)
    }
  }
  return prefixed
}

export function storedFilterOf(filter: NarsilMetadataFilter | undefined): FilterExpression | undefined {
  if (filter === undefined || filter === null) return undefined
  return metadataExpression(filter, 0)
}

export function testsAtEveryLevel(filter: FilterExpression): boolean {
  const parts = [filter.fields, filter.and, filter.or, filter.not].filter(part => part !== undefined)
  if (parts.length === 0) return false
  if (filter.fields !== undefined && Object.keys(filter.fields).length === 0) return false
  for (const branches of [filter.and, filter.or]) {
    if (branches !== undefined && (branches.length === 0 || !branches.every(testsAtEveryLevel))) return false
  }
  return filter.not === undefined || testsAtEveryLevel(filter.not)
}
