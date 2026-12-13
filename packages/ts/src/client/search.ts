import { ClientErrorCodes, NarsilError } from '../errors'
import { encodeJson } from '../json-encoding'
import type { IndependentResult, IndependentSearch, MergedResult, MergedSearch } from '../types/multi-search'
import type { PreflightResult, QueryResult, SuggestResult } from '../types/results'
import type { AnyDocument } from '../types/schema'
import type { QueryParams, SuggestParams } from '../types/search'
import type { Transport } from './http'
import type { RequestOptions } from './options'
import { indexPath } from './paths'
import { decodeQueryResult } from './query-response'
import { readBody } from './response-shape'

/**
 * Use {@link SearchOperations.query} to search one index over HTTP or
 * `multiQuery` to send several queries in one request.
 * The server accepts the same search settings as the embedded engine except
 * for group reducers, which require functions that JSON cannot represent.
 *
 * @public
 */
export interface SearchOperations {
  /**
   * The server ranks hits across distinct indexes before it selects a page.
   * @param request - Set `mode` to `merged` and put shared options in `merge`.
   * @param options - These settings control cancellation, the deadline, and the request headers.
   * @returns The client returns one page with the source index on each hit.
   */
  multiQuery<T = AnyDocument>(request: MergedSearch, options?: RequestOptions): Promise<MergedResult<T>>
  /**
   * The server answers each query separately, even if another index is missing.
   * @param request - Each entry selects an index and a query. You can repeat an index.
   * @param options - These settings control cancellation, the deadline, and the request headers.
   * @returns The client returns a result or an error for each entry in request order.
   * @throws The client throws a `NarsilError` if the server refuses the whole request.
   */
  multiQuery<T = AnyDocument>(request: IndependentSearch, options?: RequestOptions): Promise<IndependentResult<T>>
  /**
   * Runs a search and returns the ranked hits.
   *
   * The parameters hold the text, the filters, the sort, the facets, the
   * grouping, and the vector or hybrid settings, exactly as the engine takes
   * them. Where a vector search names `text` instead of a vector, the server
   * must hold the embedding adapter the index was created with.
   *
   * @typeParam T - This is the shape of the stored documents, which flows
   * through to each hit's `document`.
   * @param indexName - This names the index to search.
   * @param params - These carry everything the search asks for.
   * @param options - This sets the signal, the deadline, and the headers for
   * this request.
   * @returns The result holds the hits, the total match count, and whatever
   * else the query asked for.
   * @throws A `NarsilError` with `SEARCH_RESULT_WINDOW_EXCEEDED` where `offset`
   * plus `limit` passes the server's result window, which the cursor pages
   * beyond.
   * @throws A `NarsilError` with `INVALID_REQUEST` where `limit` alone passes
   * `limits.maxFetchDocuments`, which the server checks before the window.
   */
  query<T = AnyDocument>(indexName: string, params: QueryParams, options?: RequestOptions): Promise<QueryResult<T>>
  /**
   * Counts what a search would match, without building or ranking a single hit,
   * which is enough to show a result count beside a filter.
   *
   * @param indexName - This names the index to count in.
   * @param params - These are the parameters {@link SearchOperations.query}
   * takes.
   * @param options - This sets the signal, the deadline, and the headers for
   * this request.
   * @returns The result holds the match count and how long it took.
   */
  preflight(indexName: string, params: QueryParams, options?: RequestOptions): Promise<PreflightResult>
  /**
   * Completes a prefix from the terms the index holds, ready to offer as
   * you-type suggestions.
   *
   * @param indexName - This names the index to complete from.
   * @param params - These set the prefix and how many completions to return.
   * @param options - This sets the signal, the deadline, and the headers for
   * this request.
   * @returns The completions run most widely used first.
   */
  suggest(indexName: string, params: SuggestParams, options?: RequestOptions): Promise<SuggestResult>
}

export function createSearchOperations(transport: Transport): SearchOperations {
  async function post<T>(path: string, params: unknown, options: RequestOptions | undefined): Promise<T> {
    const payload = await transport.json({
      method: 'POST',
      path,
      body: encodeJson(params),
      contentType: 'application/json',
      repeatable: true,
      options,
    })
    return readBody<T>(payload, path)
  }

  return {
    multiQuery: (async (request: IndependentSearch | MergedSearch, options?: RequestOptions) => {
      const path = '/multi-search'
      const answer = await post<IndependentResult | MergedResult>(path, request, options)
      function invalid(): never {
        throw new NarsilError(ClientErrorCodes.CLIENT_INVALID_RESPONSE, 'Invalid multi-search response')
      }
      if (request.mode === 'merged') {
        const result = decodeQueryResult(answer, path) as MergedResult
        const indexes = new Set(request.searches.map(s => s.index))
        for (const hit of [...result.hits, ...(result.groups?.flatMap(group => group.hits) ?? [])])
          if (!indexes.has(hit.index)) invalid()
        return result
      }
      if (
        !answer ||
        typeof answer !== 'object' ||
        !('results' in answer) ||
        !Array.isArray(answer.results) ||
        answer.results.length !== request.searches.length
      )
        invalid()
      for (const [i, item] of answer.results.entries()) {
        if (
          !item ||
          typeof item !== 'object' ||
          item.index !== request.searches[i].index ||
          Object.hasOwn(item, 'result') === Object.hasOwn(item, 'error')
        )
          invalid()
        if ('result' in item) decodeQueryResult(item.result, path)
        else if (typeof item.error?.code !== 'string' || typeof item.error.message !== 'string') invalid()
      }
      return answer
    }) as SearchOperations['multiQuery'],
    async query<T = AnyDocument>(indexName: string, params: QueryParams, options?: RequestOptions) {
      const path = `${indexPath(indexName)}/search`
      return decodeQueryResult<T>(await post<unknown>(path, params, options), path)
    },
    preflight(indexName, params, options) {
      return post<PreflightResult>(`${indexPath(indexName)}/search/preflight`, params, options)
    },
    suggest(indexName, params, options) {
      return post<SuggestResult>(`${indexPath(indexName)}/suggest`, params, options)
    },
  }
}
