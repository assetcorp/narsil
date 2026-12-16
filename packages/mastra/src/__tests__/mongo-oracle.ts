function valueAt(metadata: Record<string, unknown>, path: string): unknown {
  let current: unknown = metadata
  for (const segment of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function equalsMongo(value: unknown, operand: unknown): boolean {
  if (operand === null) return value === null || value === undefined
  if (Array.isArray(value)) return value.some(element => element === operand)
  return value === operand
}

function compares(value: unknown, operator: string, operand: unknown): boolean {
  if (typeof value !== typeof operand || (typeof value !== 'number' && typeof value !== 'string')) return false
  const left = value as number | string
  const right = operand as number | string
  if (operator === '$gt') return left > right
  if (operator === '$gte') return left >= right
  if (operator === '$lt') return left < right
  return left <= right
}

function regexMatches(value: unknown, source: unknown, options: unknown): boolean {
  const pattern = new RegExp(source as string, typeof options === 'string' ? options : '')
  if (Array.isArray(value)) return value.some(each => typeof each === 'string' && pattern.test(each))
  return typeof value === 'string' && pattern.test(value)
}

function operatorMatches(value: unknown, operator: string, operand: unknown, condition: object): boolean {
  switch (operator) {
    case '$eq':
      return equalsMongo(value, operand)
    case '$ne':
      return !equalsMongo(value, operand)
    case '$in':
      return (operand as unknown[]).some(each => equalsMongo(value, each))
    case '$nin':
      return !(operand as unknown[]).some(each => equalsMongo(value, each))
    case '$all':
      return (
        Array.isArray(value) &&
        (operand as unknown[]).length > 0 &&
        (operand as unknown[]).every(each => value.includes(each))
      )
    case '$exists':
      return operand === (value !== undefined && value !== null)
    case '$regex':
      return regexMatches(value, operand, (condition as Record<string, unknown>).$options)
    case '$options':
      return true
    case '$not':
      return !fieldMatches(value, operand)
    default:
      return compares(value, operator, operand)
  }
}

function fieldMatches(value: unknown, condition: unknown): boolean {
  if (condition instanceof RegExp) return typeof value === 'string' && condition.test(value)
  if (Array.isArray(condition)) return condition.some(operand => equalsMongo(value, operand))
  if (typeof condition !== 'object' || condition === null) return equalsMongo(value, condition)
  return Object.entries(condition).every(([operator, operand]) => operatorMatches(value, operator, operand, condition))
}

export function mongoMatches(metadata: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$and') return (condition as Record<string, unknown>[]).every(each => mongoMatches(metadata, each))
    if (key === '$or') return (condition as Record<string, unknown>[]).some(each => mongoMatches(metadata, each))
    if (key === '$nor') return !(condition as Record<string, unknown>[]).some(each => mongoMatches(metadata, each))
    if (key === '$not') return !mongoMatches(metadata, condition as Record<string, unknown>)
    return fieldMatches(valueAt(metadata, key), condition)
  })
}
