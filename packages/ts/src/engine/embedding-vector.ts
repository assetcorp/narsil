import { ErrorCodes, NarsilError } from '#platform/embed-host'

export function validateVector(vector: unknown, targetField: string, expectedDimensions: number): Float32Array {
  if (!(vector instanceof Float32Array)) {
    throw new NarsilError(
      ErrorCodes.EMBEDDING_FAILED,
      `Adapter returned ${typeof vector} for field "${targetField}", expected Float32Array`,
      { field: targetField, returnedType: typeof vector },
    )
  }
  if (vector.length !== expectedDimensions) {
    throw new NarsilError(
      ErrorCodes.EMBEDDING_DIMENSION_MISMATCH,
      `Adapter returned ${vector.length}-dimensional vector for field "${targetField}", expected ${expectedDimensions}`,
      { field: targetField, expected: expectedDimensions, actual: vector.length },
    )
  }
  for (let i = 0; i < vector.length; i++) {
    if (!Number.isFinite(vector[i])) {
      throw new NarsilError(
        ErrorCodes.EMBEDDING_FAILED,
        `Adapter returned vector with ${vector[i]} at index ${i} for field "${targetField}"`,
        { field: targetField, index: i },
      )
    }
  }
  return vector
}

export function embeddingPrefix(vector: Float32Array, dimensions: number | undefined, field: string): Float32Array {
  if (dimensions === undefined || dimensions === vector.length) return vector
  let sum = 0
  for (let i = 0; i < dimensions; i++) sum += vector[i] * vector[i]
  if (sum === 0) {
    throw new NarsilError(
      ErrorCodes.EMBEDDING_FAILED,
      `The first ${dimensions} values of the embedding for "${field}" are all zero`,
      { field, dimensions },
    )
  }
  const norm = Math.sqrt(sum)
  const prefix = new Float32Array(dimensions)
  for (let i = 0; i < dimensions; i++) prefix[i] = vector[i] / norm
  return prefix
}
