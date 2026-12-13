export type NativeKeywordSearch = typeof import('../keyword-score/native').searchInTheCore

export let nativeKeywordSearch: NativeKeywordSearch | null = null

export function installNativeKeywordSearch(search: NativeKeywordSearch): void {
  nativeKeywordSearch = search
}
