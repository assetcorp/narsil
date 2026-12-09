import { decodeText } from '../../../serialization/shared-text'
import type { SerializedSurfaceForms } from '../../../types/internal'
import { encodeStringBlob } from './string-blob'

export interface SurfaceTableData {
  blob: Uint8Array
  offsets: Uint32Array
  counts: Uint32Array
}

const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

export function encodeSurfaceTable(forms: SerializedSurfaceForms): SurfaceTableData {
  const surfaceThenToken: string[] = []
  const entryCounts: number[] = []
  for (const surface of Object.keys(forms)) {
    const value = forms[surface]
    if (!Array.isArray(value)) continue
    surfaceThenToken.push(surface, value[1])
    entryCounts.push(value[0])
  }
  const { blob, offsets } = encodeStringBlob(surfaceThenToken)
  return { blob, offsets, counts: Uint32Array.from(entryCounts) }
}

export function decodeSurfaceTable(table: SurfaceTableData): SerializedSurfaceForms {
  const forms: SerializedSurfaceForms = Object.create(null)
  for (let i = 0; i < table.counts.length; i++) {
    const surface = decodeText(decoder, table.blob.subarray(table.offsets[2 * i], table.offsets[2 * i + 1]))
    const token = decodeText(decoder, table.blob.subarray(table.offsets[2 * i + 1], table.offsets[2 * i + 2]))
    forms[surface] = [table.counts[i], token]
  }
  return forms
}
