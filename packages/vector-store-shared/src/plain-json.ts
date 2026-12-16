import { ErrorCodes, NarsilError } from '@delali/narsil/client'
import { MAX_METADATA_DEPTH } from './constants'
import { isPlainRecord } from './plain-record'

function refuse(position: string, path: string, reason: string): never {
  const where = path === '' ? position : `${position} at "${path}"`
  throw new NarsilError(ErrorCodes.DOC_VALIDATION_FAILED, `${where} ${reason}`, { position, path })
}

function describeValue(value: unknown): string {
  if (typeof value !== 'object' || value === null) return `a ${typeof value}`
  const name = Object.getPrototypeOf(value)?.constructor?.name
  return typeof name === 'string' && name.length > 0 ? `a ${name}` : 'an object with a custom prototype'
}

function plainValue(value: unknown, position: string, path: string, open: Set<object>): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return value
    return refuse(position, path, `holds ${value}, which is not a finite number`)
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return refuse(position, path, 'holds an invalid date')
    return value.toISOString()
  }
  if (typeof value !== 'object') return refuse(position, path, `holds ${describeValue(value)}, which JSON can't hold`)
  if (open.size >= MAX_METADATA_DEPTH) return refuse(position, path, `nests deeper than ${MAX_METADATA_DEPTH} levels`)
  if (open.has(value)) return refuse(position, path, 'refers back to itself')
  if (!Array.isArray(value) && !isPlainRecord(value)) {
    return refuse(position, path, `holds ${describeValue(value)}, so pass plain objects, lists, and dates alone`)
  }
  open.add(value)
  try {
    if (Array.isArray(value)) {
      return Array.from(value, (element, at) => {
        if (element === undefined) return refuse(position, `${path}[${at}]`, 'holds undefined')
        return plainValue(element, position, `${path}[${at}]`, open)
      })
    }
    const plain: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue
      Object.defineProperty(plain, key, {
        value: plainValue(entry, position, path === '' ? key : `${path}.${key}`, open),
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    return plain
  } finally {
    open.delete(value)
  }
}

export function plainJsonRecord(value: Record<string, unknown>, position: string): Record<string, unknown> {
  return plainValue(value, position, '', new Set()) as Record<string, unknown>
}
