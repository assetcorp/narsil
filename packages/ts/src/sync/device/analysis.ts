import { hasStopWords, hasTokenizer } from '../../analysis/registry'
import { ClientErrorCodes, NarsilError } from '../../errors'
import { getLanguage, hasLanguage } from '../../languages/registry'
import type { DeviceSyncAnalysis } from './types'

/**
 * Checks the registered text analysis on the runtime that holds a replica.
 *
 * @param indexName - The index that the device is restoring.
 * @param analysis - The server's text analysis settings.
 * @returns Whether the local language revision requires the engine to rebuild the terms.
 * @throws A `NarsilError` with `SYNC_ANALYSIS_UNAVAILABLE` when a registration is missing.
 * @internal
 */
export function checkDeviceAnalysis(indexName: string, analysis: DeviceSyncAnalysis): boolean {
  const missing: string[] = []
  if (!hasLanguage(analysis.language)) missing.push(`language "${analysis.language}"`)
  if (analysis.tokenizer !== undefined && !hasTokenizer(analysis.tokenizer)) {
    missing.push(`tokenizer "${analysis.tokenizer}"`)
  }
  if (analysis.stopWords !== undefined && !hasStopWords(analysis.stopWords)) {
    missing.push(`stop words "${analysis.stopWords}"`)
  }
  if (missing.length === 0) {
    return (
      analysis.analysisRevision !== undefined && getLanguage(analysis.language).revision !== analysis.analysisRevision
    )
  }
  throw new NarsilError(
    ClientErrorCodes.SYNC_ANALYSIS_UNAVAILABLE,
    `Index "${indexName}" on the server analyses text with ${missing.join(', ')}, which this device has not registered, so the device keeps its copy. Register them and sync again`,
    { indexName, missing },
  )
}
