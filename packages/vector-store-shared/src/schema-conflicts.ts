import type { SchemaDefinition } from '@delali/narsil'
import { isPlainRecord } from './plain-record'

export interface SchemaConflict {
  readonly key: string
  readonly declared: string | undefined
  readonly wanted: string
}

function canonicalType(type: string): string {
  const [base = '', ...options] = type.split(':')
  return [base, ...options.sort()].join(':')
}

function described(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  return isPlainRecord(value) ? 'an object' : undefined
}

export function describeConflicts(conflicts: readonly SchemaConflict[]): string {
  return conflicts
    .map(conflict =>
      conflict.declared === undefined
        ? `metadata.${conflict.key} is not declared, while this store declares it as ${conflict.wanted}`
        : `metadata.${conflict.key} is declared as ${conflict.declared}, while this store declares it as ${conflict.wanted}`,
    )
    .join('; ')
}

export function metadataSchemaConflicts(declared: unknown, wanted: SchemaDefinition, prefix = ''): SchemaConflict[] {
  const conflicts: SchemaConflict[] = []
  for (const [key, type] of Object.entries(wanted)) {
    const path = prefix === '' ? key : `${prefix}.${key}`
    const existing = isPlainRecord(declared) && Object.hasOwn(declared, key) ? declared[key] : undefined
    if (isPlainRecord(type)) {
      if (isPlainRecord(existing)) conflicts.push(...metadataSchemaConflicts(existing, type as SchemaDefinition, path))
      else conflicts.push({ key: path, declared: described(existing), wanted: 'an object' })
    } else if (typeof type === 'string') {
      if (typeof existing !== 'string' || canonicalType(existing) !== canonicalType(type)) {
        conflicts.push({ key: path, declared: described(existing), wanted: type })
      }
    }
  }
  return conflicts
}
