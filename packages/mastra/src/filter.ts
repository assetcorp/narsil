import type { FilterExpression } from '@delali/narsil'
import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import { isPlainRecord, METADATA_FIELD, requireSelectiveFilter } from '@delali/narsil-vector-store-shared'
import {
  BaseFilterTranslator,
  type BlacklistedRootOperators,
  type LogicalOperatorValueMap,
  type OperatorSupport,
  type OperatorValueMap,
  type VectorFilter,
} from '@mastra/core/vector/filter'
import { CASE_FOLD_FLAG, REGEX_FLAGS_ACCEPTED } from './constants'

type NarsilOperatorValueMap = Omit<OperatorValueMap, '$elemMatch'>

/**
 * The metadata filter that {@link NarsilVector} accepts: Mastra's filter
 * syntax, with operators such as `$eq` and `$in`, except `$elemMatch`.
 *
 * @public
 */
export type NarsilVectorFilter = VectorFilter<
  keyof NarsilOperatorValueMap,
  NarsilOperatorValueMap,
  LogicalOperatorValueMap,
  BlacklistedRootOperators
>

type Scalar = string | number | boolean

function invalid(message: string): never {
  throw new NarsilError(ErrorCodes.SEARCH_INVALID_FILTER, message)
}

export function isEmptyFilter(filter: NarsilVectorFilter | null | undefined): boolean {
  return filter === undefined || filter === null || Object.keys(filter).length === 0
}

export function selectionOf(
  translator: NarsilFilterTranslator,
  filter: NarsilVectorFilter | undefined,
  purpose: string,
): FilterExpression | undefined {
  const translated = translator.translate(filter)
  return translated === undefined ? undefined : requireSelectiveFilter(translated, purpose)
}

function matchesNothing(): FilterExpression {
  return { not: {} }
}

function fieldTest(field: string, condition: Record<string, unknown>): FilterExpression {
  return { fields: { [field]: condition } }
}

function allOf(parts: FilterExpression[]): FilterExpression {
  const [only] = parts
  if (parts.length === 1 && only !== undefined) return only
  return parts.length === 0 ? {} : { and: parts }
}

/**
 * Turns a Mastra metadata filter into the filter expression that a Narsil
 * query takes, with every field path placed under the stored `metadata`.
 *
 * `$ne` and `$nin` also match a vector whose metadata lacks the field, and
 * `$exists: false` matches a field set to `null`. The translator throws a `NarsilError`
 * with `SEARCH_INVALID_FILTER` for `$elemMatch`, for a regular expression
 * flag other than `i`, `s`, and `u`, and for an operand that its operator
 * can't compare.
 *
 * @public
 */
export class NarsilFilterTranslator extends BaseFilterTranslator<NarsilVectorFilter, FilterExpression | undefined> {
  /**
   * Lists the operators that the translator accepts: Mastra's defaults, with
   * `$in`, `$nin`, and `$all` as the list operators.
   *
   * @returns The supported operators, grouped by kind.
   */
  protected override getSupportedOperators(): OperatorSupport {
    return { ...BaseFilterTranslator.DEFAULT_OPERATORS, array: ['$in', '$nin', '$all'], custom: [] }
  }

  /**
   * Translates one filter.
   *
   * @param filter - The Mastra filter. An empty or absent filter matches every vector.
   * @returns The Narsil filter expression, or `undefined` for an empty filter.
   */
  translate(filter?: NarsilVectorFilter): FilterExpression | undefined {
    if (filter === undefined || filter === null || this.isEmpty(filter)) return undefined
    try {
      this.validateFilter(filter)
    } catch (error) {
      invalid(error instanceof Error ? error.message : String(error))
    }
    return this.#condition(filter, '')
  }

  #condition(node: unknown, prefix: string): FilterExpression {
    if (!isPlainRecord(node)) invalid('Each condition of a filter has to be an object')
    const parts: FilterExpression[] = []
    for (const [key, value] of Object.entries(node)) {
      if (key === '$and' || key === '$or' || key === '$nor') {
        if (!Array.isArray(value) || value.length === 0) invalid(`${key} takes a list of at least one condition`)
        const branches = value.map(branch => this.#condition(branch, prefix))
        if (key === '$and') parts.push({ and: branches })
        else if (key === '$or') parts.push({ or: branches })
        else parts.push({ not: { or: branches } })
      } else if (key === '$not') {
        parts.push({ not: this.#condition(value, prefix) })
      } else if (this.isOperator(key)) {
        invalid(`${key} has to follow a field name`)
      } else {
        parts.push(this.#field(prefix === '' ? key : `${prefix}.${key}`, value))
      }
    }
    return allOf(parts)
  }

  #field(path: string, value: unknown): FilterExpression {
    if (value instanceof RegExp) return this.#regex(path, value, undefined)
    if (Array.isArray(value)) return this.#operator(path, '$in', value)
    if (!isPlainRecord(value)) return this.#operator(path, '$eq', value)
    const keys = Object.keys(value)
    if (keys.length === 0) invalid(`Field "${path}" is compared with an empty object`)
    const operators = keys.filter(key => this.isOperator(key))
    if (operators.length === 0) return this.#condition(value, path)
    if (operators.length !== keys.length) invalid(`Field "${path}" mixes operators with field names`)
    if (Object.hasOwn(value, '$options') && !Object.hasOwn(value, '$regex')) {
      invalid(`Field "${path}" sets $options without $regex`)
    }
    const parts: FilterExpression[] = []
    for (const operator of operators) {
      if (operator === '$options') continue
      if (operator === '$regex') parts.push(this.#regex(path, value.$regex, value.$options))
      else parts.push(this.#operator(path, operator, value[operator]))
    }
    return allOf(parts)
  }

  #operator(path: string, operator: string, operand: unknown): FilterExpression {
    const field = `${METADATA_FIELD}.${path}`
    switch (operator) {
      case '$eq':
        return this.#equals(field, path, operand)
      case '$ne':
        return { not: this.#equals(field, path, operand) }
      case '$gt':
      case '$gte':
      case '$lt':
      case '$lte':
        return fieldTest(field, { [operator.slice(1)]: this.#ordered(path, operator, operand) })
      case '$in':
        return this.#anyOf(field, path, operator, operand)
      case '$nin':
        return { not: this.#anyOf(field, path, operator, operand) }
      case '$all':
        return this.#all(field, path, operand)
      case '$exists':
        if (typeof operand !== 'boolean') invalid(`$exists on field "${path}" takes true or false`)
        return fieldTest(field, operand ? { exists: true } : { notExists: true })
      case '$not':
        if (operand instanceof RegExp) return { not: this.#regex(path, operand, undefined) }
        if (!isPlainRecord(operand))
          invalid(`$not on field "${path}" takes an object of operators or a regular expression`)
        return { not: this.#field(path, operand) }
      default:
        return invalid(`Narsil has no filter for ${operator}, which field "${path}" uses`)
    }
  }

  #scalar(path: string, operator: string, operand: unknown): Scalar {
    const value: unknown = this.normalizeComparisonValue(operand)
    if (typeof value === 'string' || typeof value === 'boolean') return value
    if (typeof value === 'number' && Number.isFinite(value)) return value
    return invalid(`${operator} on field "${path}" takes a string, a finite number, a boolean, or a date`)
  }

  #equals(field: string, path: string, operand: unknown): FilterExpression {
    if (operand === null || operand === undefined) return fieldTest(field, { notExists: true })
    return fieldTest(field, { eq: this.#scalar(path, '$eq', operand) })
  }

  #ordered(path: string, operator: string, operand: unknown): string | number {
    const value = this.#scalar(path, operator, operand)
    if (typeof value === 'boolean') invalid(`${operator} on field "${path}" can't order a boolean`)
    return value
  }

  #anyOf(field: string, path: string, operator: string, operand: unknown): FilterExpression {
    if (!Array.isArray(operand)) invalid(`${operator} on field "${path}" takes a list`)
    if (operand.length === 0) return matchesNothing()
    const values = operand.map(value =>
      value === null || value === undefined ? null : this.#scalar(path, operator, value),
    )
    if (values.every(value => typeof value === 'string')) return fieldTest(field, { in: values })
    const [only] = values
    if (values.length === 1 && only !== undefined) return this.#equals(field, path, only)
    return { or: values.map(value => this.#equals(field, path, value)) }
  }

  #all(field: string, path: string, operand: unknown): FilterExpression {
    if (!Array.isArray(operand)) invalid(`$all on field "${path}" takes a list`)
    if (operand.length === 0) return matchesNothing()
    return fieldTest(field, { containsAll: operand.map(value => this.#scalar(path, '$all', value)) })
  }

  #regex(path: string, pattern: unknown, options: unknown): FilterExpression {
    let source: string
    let flags = ''
    if (pattern instanceof RegExp) {
      source = pattern.source
      flags = pattern.flags
    } else if (typeof pattern === 'string') {
      source = pattern
    } else {
      return invalid(`$regex on field "${path}" takes a string or a regular expression`)
    }
    if (options !== undefined && typeof options !== 'string') invalid(`$options on field "${path}" takes a string`)
    flags += options ?? ''
    for (const flag of flags) {
      if (!REGEX_FLAGS_ACCEPTED.includes(flag)) {
        invalid(
          `The regular expression on field "${path}" sets flag "${flag}", while Narsil accepts only ${[...REGEX_FLAGS_ACCEPTED].join(', ')}`,
        )
      }
    }
    return fieldTest(`${METADATA_FIELD}.${path}`, {
      regex: source,
      ...(flags.includes(CASE_FOLD_FLAG) ? { caseFold: true } : {}),
    })
  }
}
