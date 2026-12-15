import type { FilterExpression } from '@delali/narsil'
import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import { isPlainRecord } from './plain-record'

type Scope = 'every' | 'none' | 'some'

const FIELD_TEST_MODIFIERS: ReadonlySet<string> = new Set(['caseFold', 'tolerance'])
const LIST_TESTS_THAT_MATCH_NOTHING_WHEN_EMPTY = ['in', 'matchesAny']

function allOf(scopes: readonly Scope[]): Scope {
  if (scopes.includes('none')) return 'none'
  return scopes.every(scope => scope === 'every') ? 'every' : 'some'
}

function anyOf(scopes: readonly Scope[]): Scope {
  if (scopes.length === 0 || scopes.includes('every')) return 'every'
  return scopes.every(scope => scope === 'none') ? 'none' : 'some'
}

function negated(scope: Scope): Scope {
  if (scope === 'every') return 'none'
  return scope === 'none' ? 'every' : 'some'
}

export function testsSomething(test: Readonly<Record<string, unknown>>): boolean {
  return Object.entries(test).some(([operator, operand]) => {
    if (operand === undefined || FIELD_TEST_MODIFIERS.has(operator)) return false
    if (operator !== 'size') return true
    return isPlainRecord(operand) && Object.values(operand).some(value => value !== undefined)
  })
}

function fieldScope(test: unknown): Scope {
  if (!isPlainRecord(test)) return 'some'
  for (const operator of LIST_TESTS_THAT_MATCH_NOTHING_WHEN_EMPTY) {
    const operand = test[operator]
    if (Array.isArray(operand) && operand.length === 0) return 'none'
  }
  return testsSomething(test) ? 'some' : 'every'
}

function scopeOf(filter: FilterExpression): Scope {
  const parts: Scope[] = Object.values(filter.fields ?? {}).map(fieldScope)
  if (filter.and !== undefined) parts.push(allOf(filter.and.map(scopeOf)))
  if (filter.or !== undefined) parts.push(anyOf(filter.or.map(scopeOf)))
  if (filter.not !== undefined) parts.push(negated(scopeOf(filter.not)))
  return allOf(parts)
}

export function requireSelectiveFilter(filter: FilterExpression | undefined, purpose: string): FilterExpression {
  if (filter !== undefined && scopeOf(filter) !== 'every') return filter
  throw new NarsilError(
    ErrorCodes.SEARCH_INVALID_FILTER,
    `A filter that ${purpose} has to test at least one metadata key, and this one matches every document by its structure alone`,
  )
}
