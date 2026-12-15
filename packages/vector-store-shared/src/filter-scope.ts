import type { FilterExpression } from '@delali/narsil'
import { ErrorCodes, NarsilError } from '@delali/narsil/client'

type Scope = 'every' | 'none' | 'some'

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

function scopeOf(filter: FilterExpression): Scope {
  const parts: Scope[] = []
  if (filter.fields !== undefined && Object.keys(filter.fields).length > 0) parts.push('some')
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
