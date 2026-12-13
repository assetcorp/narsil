import { ErrorCodes, NarsilError } from '#platform/multi-search-host'
import { MAX_BINDING_BYTES, MAX_DEPTH, MAX_RESPONSE_BYTES } from './constants'

function stringBytes(value: string, remaining: number) {
  let bytes = 2
  for (let i = 0; i < value.length && bytes <= remaining; i++) {
    const c = value.charCodeAt(i)
    if (c === 34 || c === 92 || c === 8 || c === 9 || c === 10 || c === 12 || c === 13) bytes += 2
    else if (c < 32) bytes += 6
    else if (c < 128) bytes++
    else if (c < 2048) bytes += 2
    else if (c < 0xd800 || c > 0xdfff) bytes += 3
    else if (c <= 0xdbff && value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff) {
      bytes += 4
      i++
    } else bytes += 6
  }
  return bytes
}
function measure(value: unknown, remaining: number, depth: number): number {
  if (remaining < 0 || depth > MAX_DEPTH) return remaining + 1
  if (typeof value === 'string') return stringBytes(value, remaining)
  if (typeof value === 'number') return Number.isFinite(value) ? String(value).length : 4
  if (typeof value === 'boolean') return value ? 4 : 5
  if (!value || typeof value !== 'object') return 4
  let bytes = 2
  if (Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView))) {
    const list = value as ArrayLike<unknown>
    if (list.length > remaining) return remaining + 1
    for (let i = 0; i < list.length && bytes <= remaining; i++)
      bytes += (i ? 1 : 0) + measure(list[i], remaining - bytes, depth + 1)
  } else {
    for (const key of Object.keys(value)) {
      const item = Reflect.get(value, key)
      if (item === undefined || typeof item === 'function') continue
      bytes += (bytes > 2 ? 1 : 0) + stringBytes(key, remaining - bytes) + 1
      bytes += measure(item, remaining - bytes, depth + 1)
      if (bytes > remaining) break
    }
  }
  return bytes
}
export function checkInput(value: unknown) {
  if (measure(value, MAX_BINDING_BYTES, 0) > MAX_BINDING_BYTES)
    throw new NarsilError(ErrorCodes.SEARCH_WORK_CAP_EXCEEDED, 'The multi-search request exceeds the input budget')
}
export function checkResponse(value: unknown, used = 0) {
  const total = used + measure(value, MAX_RESPONSE_BYTES - used, 0)
  if (total > MAX_RESPONSE_BYTES)
    throw new NarsilError(ErrorCodes.SEARCH_RESPONSE_TOO_LARGE, 'The multi-search response exceeds the byte limit')
  return total
}
