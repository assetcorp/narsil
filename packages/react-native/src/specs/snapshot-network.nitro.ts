import type { HybridObject } from 'react-native-nitro-modules'

export interface SnapshotResponse {
  status: number
  headers: Record<string, string>
}

export interface NarsilSnapshotNetwork extends HybridObject<{ ios: 'swift'; android: 'kotlin' }> {
  open(id: string, url: string, headers: Record<string, string>): Promise<SnapshotResponse>
  read(id: string, bytes: number): Promise<ArrayBuffer | null>
  cancel(id: string): void
}
