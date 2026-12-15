import type { FieldFilter, FilterExpression } from '@delali/narsil'
import type { EmbeddingsInterface } from '@langchain/core/embeddings'

export class TableEmbeddings implements EmbeddingsInterface {
  readonly table: Map<string, number[]>
  embeddedTexts = 0

  constructor(table: Map<string, number[]>) {
    this.table = table
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    this.embeddedTexts += texts.length
    return texts.map(text => this.#vectorOf(text))
  }

  async embedQuery(text: string): Promise<number[]> {
    this.embeddedTexts += 1
    return this.#vectorOf(text)
  }

  #vectorOf(text: string): number[] {
    const vector = this.table.get(text)
    if (vector === undefined) throw new Error(`The test table holds no vector for "${text}"`)
    return vector
  }
}

function valueAt(metadata: Record<string, unknown>, path: string): unknown {
  let current: unknown = metadata
  for (const segment of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function testPasses(value: unknown, test: FieldFilter): boolean {
  const checks = test as Record<string, unknown>
  const present = value !== undefined && value !== null
  const values = Array.isArray(value) ? value : [value]
  return Object.entries(checks).every(([operator, operand]) => {
    switch (operator) {
      case 'eq':
        return values.includes(operand)
      case 'in':
        return (operand as unknown[]).some(each => values.includes(each))
      case 'gt':
        return typeof value === 'number' && value > (operand as number)
      case 'gte':
        return typeof value === 'number' && value >= (operand as number)
      case 'lt':
        return typeof value === 'number' && value < (operand as number)
      case 'lte':
        return typeof value === 'number' && value <= (operand as number)
      case 'exists':
        return present === operand
      case 'notExists':
        return present !== operand
      default:
        throw new Error(`The test oracle has no rule for ${operator}`)
    }
  })
}

export function metadataMatches(metadata: Record<string, unknown>, filter: FilterExpression | undefined): boolean {
  if (filter === undefined) return true
  const fields = Object.entries(filter.fields ?? {}).every(([path, test]) => testPasses(valueAt(metadata, path), test))
  const and = (filter.and ?? []).every(each => metadataMatches(metadata, each))
  const or =
    filter.or === undefined || filter.or.length === 0 || filter.or.some(each => metadataMatches(metadata, each))
  const not = filter.not === undefined || !metadataMatches(metadata, filter.not)
  return fields && and && or && not
}
