import type * as Host from './host'

type Bindings = Omit<typeof Host, 'bindMultiSearchHost'>
export let ErrorCodes: Bindings['ErrorCodes']
export let NarsilError: Bindings['NarsilError']
export let answerFromOneState: Bindings['answerFromOneState']
export let bindingBytes: Bindings['bindingBytes']
export let broadcastStatsFor: Bindings['broadcastStatsFor']
export let phraseReadinessOf: Bindings['phraseReadinessOf']
export let clampLimit: Bindings['clampLimit']
export let clampOffset: Bindings['clampOffset']
export let computeOrdinalLayout: Bindings['computeOrdinalLayout']
export let scoreFulltext: Bindings['scoreFulltext']
export let scoreSegments: Bindings['scoreSegments']
export let partitionDocumentFrequency: Bindings['partitionDocumentFrequency']
export let compareCodePoints: Bindings['compareCodePoints']
export let compareScores: Bindings['compareScores']
export let createPatternWorkMeter: Bindings['createPatternWorkMeter']
export let encodeScore: Bindings['encodeScore']
export let decodeScore: Bindings['decodeScore']
export let decodeCursorText: Bindings['decodeCursorText']
export let encodeCursorText: Bindings['encodeCursorText']
export let exceedsCodePoints: Bindings['exceedsCodePoints']
export let fanOutQuery: Bindings['fanOutQuery']
export let fillHits: Bindings['fillHits']
export let flattenSchema: Bindings['flattenSchema']
export let generateId: Bindings['generateId']
export let importOptionalReads: Bindings['importOptionalReads']
export let indexFolds: Bindings['indexFolds']
export let isNarsilError: Bindings['isNarsilError']
export let isWordIndexedFieldType: Bindings['isWordIndexedFieldType']
export let lazyQueryBinding: Bindings['lazyQueryBinding']
export let loadDigest: Bindings['loadDigest']
export let loadFoldingForQuery: Bindings['loadFoldingForQuery']
export let loadMessagePackForStoredValues: Bindings['loadMessagePackForStoredValues']
export let loadQueryCode: Bindings['loadQueryCode']
export let loadRerankRuntime: Bindings['loadRerankRuntime']
export let loadResolveVectorText: Bindings['loadResolveVectorText']
export let mergeBM25Levels: Bindings['mergeBM25Levels']
export let mergeEntries: Bindings['mergeEntries']
export let normalizeSort: Bindings['normalizeSort']
export let now: Bindings['now']
export let partitionsIn: Bindings['partitionsIn']
export let queryStatTokens: Bindings['queryStatTokens']
export let requireKnownMode: Bindings['requireKnownMode']
export let requireLoadedVectorCode: Bindings['requireLoadedVectorCode']
export let requireUsablePhrases: Bindings['requireUsablePhrases']
export let requireVectorSearchable: Bindings['requireVectorSearchable']
export let requireWithinResultWindow: Bindings['requireWithinResultWindow']
export let resolveProjection: Bindings['resolveProjection']
export let runEngineQuery: Bindings['runEngineQuery']
export let runtimeHost: Bindings['runtimeHost']
export let scoringConfigFor: Bindings['scoringConfigFor']
export let searchOptionsFor: Bindings['searchOptionsFor']
export let sortModeOf: Bindings['sortModeOf']
export let sortModesOf: Bindings['sortModesOf']
export let sortSignatureOf: Bindings['sortSignatureOf']
export let validQueryParams: Bindings['validQueryParams']
export let validateIndexName: Bindings['validateIndexName']
export let vectorQueryHost: Bindings['vectorQueryHost']
export function bindMultiSearchHost(
  host: import('../engine/optional-code-host').OptionalCodeHost,
  services: Host.SearchServices,
): void {
  ;({
    ErrorCodes,
    NarsilError,
    clampLimit,
    compareCodePoints,
    compareScores,
    createPatternWorkMeter,
    flattenSchema,
    generateId,
    indexFolds,
    isNarsilError,
    loadDigest,
    normalizeSort,
    now,
    partitionsIn,
    requireLoadedVectorCode,
    requireWithinResultWindow,
    resolveProjection,
    sortModesOf,
    sortSignatureOf,
  } = host)
  ;[
    answerFromOneState,
    bindingBytes,
    broadcastStatsFor,
    phraseReadinessOf,
    clampOffset,
    computeOrdinalLayout,
    scoreFulltext,
    scoreSegments,
    partitionDocumentFrequency,
    encodeScore,
    decodeScore,
    decodeCursorText,
    encodeCursorText,
    exceedsCodePoints,
    fanOutQuery,
    fillHits,
    importOptionalReads,
    isWordIndexedFieldType,
    lazyQueryBinding,
    loadFoldingForQuery,
    loadMessagePackForStoredValues,
    loadQueryCode,
    loadRerankRuntime,
    loadResolveVectorText,
    mergeBM25Levels,
    mergeEntries,
    queryStatTokens,
    requireKnownMode,
    requireUsablePhrases,
    requireVectorSearchable,
    runEngineQuery,
    runtimeHost,
    scoringConfigFor,
    searchOptionsFor,
    sortModeOf,
    validQueryParams,
    validateIndexName,
    vectorQueryHost,
  ] = services
}
