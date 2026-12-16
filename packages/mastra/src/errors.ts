import { ErrorCodes, isNarsilError, ServerErrorCodes } from '@delali/narsil/client'
import { ErrorCategory, ErrorDomain, MastraError } from '@mastra/core/error'
import { createVectorErrorId } from '@mastra/core/storage'
import { STORE_NAME } from './constants'

const CALLER_FAULT_CODES: ReadonlySet<string> = new Set([
  ErrorCodes.CONFIG_INVALID,
  ErrorCodes.DOC_VALIDATION_FAILED,
  ErrorCodes.DOC_MISSING_REQUIRED_FIELD,
  ErrorCodes.DOC_ALREADY_EXISTS,
  ErrorCodes.INDEX_NOT_FOUND,
  ErrorCodes.INDEX_ALREADY_EXISTS,
  ErrorCodes.SCHEMA_INVALID_TYPE,
  ErrorCodes.SCHEMA_DEPTH_EXCEEDED,
  ErrorCodes.SCHEMA_INVALID_VECTOR_DIMENSION,
  ErrorCodes.SEARCH_INVALID_FIELD,
  ErrorCodes.SEARCH_INVALID_FILTER,
  ErrorCodes.SEARCH_RESULT_WINDOW_EXCEEDED,
  ErrorCodes.VECTOR_DIMENSION_MISMATCH,
  ErrorCodes.PARTITION_CAPACITY_EXCEEDED,
  ServerErrorCodes.INVALID_REQUEST,
  ServerErrorCodes.PAYLOAD_TOO_LARGE,
])

export function refusal(operation: string, status: string, text: string, details: Record<string, string>): MastraError {
  return new MastraError({
    id: createVectorErrorId(STORE_NAME, operation, status),
    text,
    domain: ErrorDomain.MASTRA_VECTOR,
    category: ErrorCategory.USER,
    details,
  })
}

export function failure(operation: string, error: unknown, details: Record<string, string>): MastraError {
  if (error instanceof MastraError) return error
  const narsil = isNarsilError(error)
  return new MastraError(
    {
      id: createVectorErrorId(STORE_NAME, operation, narsil ? error.code : 'FAILED'),
      text: error instanceof Error ? error.message : String(error),
      domain: ErrorDomain.MASTRA_VECTOR,
      category: narsil && CALLER_FAULT_CODES.has(error.code) ? ErrorCategory.USER : ErrorCategory.THIRD_PARTY,
      details,
    },
    error,
  )
}
