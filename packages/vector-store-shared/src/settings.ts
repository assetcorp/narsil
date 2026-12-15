import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import { DEFAULT_MAX_REQUEST_BYTES, MIN_MAX_REQUEST_BYTES } from './constants'

export function requireMaxRequestBytes(value: unknown): number {
  if (value === undefined) return DEFAULT_MAX_REQUEST_BYTES
  if (typeof value === 'number' && Number.isInteger(value) && value >= MIN_MAX_REQUEST_BYTES) return value
  throw new NarsilError(
    ErrorCodes.CONFIG_INVALID,
    `maxRequestBytes has to be a whole number of at least ${MIN_MAX_REQUEST_BYTES}`,
    { maxRequestBytes: String(value), minimum: MIN_MAX_REQUEST_BYTES },
  )
}
