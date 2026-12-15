import { type ErrorCode, ErrorCodes, NarsilError } from '../../../errors'
import { MAX_PARTITION_COUNT } from '../../constants'
import { MAX_FIELD_NAME_LENGTH, MAX_PARTITION_IDS } from '../constants'

const NULL_BYTE = String.fromCharCode(0)

export function throwInvalid(code: ErrorCode, message: string, details?: Record<string, unknown>): never {
  throw new NarsilError(code, message, details)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value)
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function restoreMissingAsNil(record: Record<string, unknown>, members: readonly string[]): void {
  for (const member of members) {
    if (!Object.hasOwn(record, member)) record[member] = null
  }
}

export function dropNilMember(record: Record<string, unknown>, member: string): void {
  if (record[member] === null) delete record[member]
}

export function validateQueryIdentity(record: Record<string, unknown>): void {
  dropNilMember(record, 'indexUuid')
  const uuid = record.indexUuid
  if (uuid !== undefined && (typeof uuid !== 'string' || uuid.length === 0)) {
    throwInvalid(ErrorCodes.CONFIG_INVALID, 'The indexUuid must be a non-empty string or absent')
  }
}

export function validateStringField(
  value: unknown,
  fieldLabel: string,
  maxLength: number,
  errorCode: ErrorCode,
): string {
  if (typeof value !== 'string') {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" must be a string`)
  }
  if (value.length === 0) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" must be a non-empty string`)
  }
  if (value.length > maxLength) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" exceeds maximum length of ${maxLength}`, {
      length: value.length,
      limit: maxLength,
    })
  }
  if (value.indexOf(NULL_BYTE) !== -1) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" must not contain null bytes`)
  }
  return value
}

export function validateOptionalString(
  value: unknown,
  fieldLabel: string,
  maxLength: number,
  errorCode: ErrorCode,
): string | null {
  if (value === null) {
    return null
  }
  return validateStringField(value, fieldLabel, maxLength, errorCode)
}

export function validateFieldName(value: unknown, fieldLabel: string, errorCode: ErrorCode): string {
  return validateStringField(value, fieldLabel, MAX_FIELD_NAME_LENGTH, errorCode)
}

export function validateAnalysisGeneration(value: unknown, payloadName: string): void {
  if (value === undefined || value === null) return
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throwInvalid(
      ErrorCodes.CONFIG_INVALID,
      `Invalid ${payloadName}: "analysisGeneration" must be a non-negative integer`,
    )
  }
}

export function validateNonNegativeInteger(
  value: unknown,
  fieldLabel: string,
  maxValue: number,
  errorCode: ErrorCode,
): number {
  if (!isInteger(value)) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" must be a finite non-negative integer`)
  }
  if (value < 0) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" must be a finite non-negative integer`)
  }
  if (value > maxValue) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" exceeds maximum value of ${maxValue}`, {
      value,
      limit: maxValue,
    })
  }
  return value
}

export function validatePositiveInteger(
  value: unknown,
  fieldLabel: string,
  maxValue: number,
  errorCode: ErrorCode,
): number {
  if (!isInteger(value)) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" must be a finite positive integer`)
  }
  if (value <= 0) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" must be a finite positive integer`)
  }
  if (value > maxValue) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" exceeds maximum value of ${maxValue}`, {
      value,
      limit: maxValue,
    })
  }
  return value
}

export function validatePartitionId(value: unknown, fieldLabel: string, errorCode: ErrorCode): number {
  if (!isInteger(value)) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" must be a finite integer`)
  }
  if (value < 0 || value >= MAX_PARTITION_COUNT) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" must be between 0 and ${MAX_PARTITION_COUNT - 1}`, {
      value,
      limit: MAX_PARTITION_COUNT,
    })
  }
  return value
}

export function validatePartitionIdsArray(value: unknown, fieldLabel: string, errorCode: ErrorCode): number[] {
  if (!Array.isArray(value)) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" must be an array`)
  }
  if (value.length > MAX_PARTITION_IDS) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" exceeds maximum length of ${MAX_PARTITION_IDS}`, {
      length: value.length,
      limit: MAX_PARTITION_IDS,
    })
  }
  for (let i = 0; i < value.length; i++) {
    validatePartitionId(value[i], `${fieldLabel}[${i}]`, errorCode)
  }
  return value as number[]
}

export function validateStringArray(
  value: unknown,
  fieldLabel: string,
  maxCount: number,
  maxStringLength: number,
  errorCode: ErrorCode,
): string[] {
  if (!Array.isArray(value)) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" must be an array`)
  }
  if (value.length > maxCount) {
    throwInvalid(errorCode, `Invalid payload: "${fieldLabel}" exceeds maximum length of ${maxCount}`, {
      length: value.length,
      limit: maxCount,
    })
  }
  for (let i = 0; i < value.length; i++) {
    validateStringField(value[i], `${fieldLabel}[${i}]`, maxStringLength, errorCode)
  }
  return value as string[]
}

export const SEARCH_INVALID_FIELD = ErrorCodes.SEARCH_INVALID_FIELD
export const SEARCH_INVALID_FILTER = ErrorCodes.SEARCH_INVALID_FILTER
export const SEARCH_INVALID_MODE = ErrorCodes.SEARCH_INVALID_MODE
export const CONFIG_INVALID = ErrorCodes.CONFIG_INVALID
