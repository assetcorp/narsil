import type { GroupResult, Hit, QueryResult } from './results'
import type { AnyDocument } from './schema'
import type { QueryParams } from './search'

/** These options apply once to the combined ranking.
 * @public
 */
export type MergeOptions = Pick<
  QueryParams,
  'sort' | 'facets' | 'group' | 'hybrid' | 'rerank' | 'includeScores' | 'limit' | 'offset' | 'searchAfter'
> & {
  /** Choose rank when the indexes use different scoring scales. */
  ranking?: 'score' | 'rank'
  /** Rank order divides each weight by this constant plus the hit's rank. The default is 60. */
  k?: number
  /** Each pin identifies its index as well as its document. */
  pinned?: Array<NonNullable<QueryParams['pinned']>[number] & { index: string }>
}

/** Each entry gives the index and its local search settings.
 * @public
 */
export interface MergeTarget {
  /** The index must appear once in the request. */
  index: string
  /** The query uses the field paths in this index. */
  query: Omit<QueryParams, keyof MergeOptions>
  /** Each common field path maps to a local field path. */
  fieldMap?: Record<string, string>
  /** Rank order gives this index a positive weight, which defaults to one. */
  weight?: number
}

/** Independent searches may repeat the same index.
 * @public
 */
export interface IndependentSearch {
  /** Omit the mode to request independent results. */
  mode?: 'independent'
  /** The engine answers these searches in order. */
  searches: Array<{ index: string; query: QueryParams }>
}

/** A merged search returns one page across distinct indexes.
 * @public
 */
export interface MergedSearch {
  /** This mode combines the rankings before pagination. */
  mode: 'merged'
  /** Each index contributes candidates to the ranking. */
  searches: MergeTarget[]
  /** These options control the combined result. */
  merge?: MergeOptions
}

/** Each entry holds the result or error of the corresponding search.
 * @public
 */
export interface IndependentResult<T = AnyDocument> {
  /** Entries follow the order of the request. */
  results: Array<
    | { index: string; result: QueryResult<T> }
    | { index: string; error: { code: string; message: string; details?: Record<string, unknown> } }
  >
}

/** The index and document ID together identify a hit.
 * @public
 */
export interface IndexedHit<T = AnyDocument> extends Hit<T> {
  /** This is the index name that you supplied in `searches`. */
  index: string
}

/** A merged page identifies the source of each hit, including those in groups.
 * @public
 */
export type MergedResult<T = AnyDocument> = Omit<QueryResult<T>, 'hits' | 'groups'> & {
  /** These hits follow the combined order. */
  hits: IndexedHit<T>[]
  /** Each group can contain hits from several indexes. */
  groups?: Array<Omit<GroupResult, 'hits'> & { hits: IndexedHit<T>[] }>
}

/** The engine selects the result type from the requested mode.
 *
 * The engine accepts up to eight multi-search requests at once.
 * If all eight are in progress, the engine will reject the next request with `TOO_MANY_REQUESTS`.
 * Each request can contain up to 32 searches and 8 MiB of input.
 * The engine limits candidate work to 100,000 entries and each response to 16 MiB.
 * @public
 */
export interface MultiSearchOperations {
  /**
   * The engine ranks hits across distinct indexes before it selects a page.
   * @param request - Set `mode` to `merged` and put shared options in `merge`.
   * @returns Each hit includes its source index. Pass the page's cursor in
   * `merge.searchAfter` to fetch the next page.
   */
  multiQuery<T = AnyDocument>(request: MergedSearch): Promise<MergedResult<T>>
  /**
   * The engine answers each query separately, even if another index is missing.
   * @param request - Each entry selects an index and a query. You can repeat an index.
   * @returns The engine returns a result or an error for each entry in request order.
   */
  multiQuery<T = AnyDocument>(request: IndependentSearch): Promise<IndependentResult<T>>
  /**
   * You can search one or more indexes in a single request.
   * @param request - The mode determines whether to merge the results.
   * @returns The engine returns a merged page or a list of independent answers.
   */
  multiQuery<T = AnyDocument>(
    request: IndependentSearch | MergedSearch,
  ): Promise<IndependentResult<T> | MergedResult<T>>
}
