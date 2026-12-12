import { bindSignalStop } from '../../core/search-stop'
import { ErrorCodes, NarsilError, ServerErrorCodes } from '../../errors'
import { encodeJson } from '../../json-encoding'
import { MAX_EXPIRY_DELAY_MS, MAX_RESPONSE_BYTES } from '../../multi-search/constants'
import { admit, independent } from '../../multi-search/independent'
import { uniqueKeys } from '../../multi-search/json'
import { type Request, readRequest } from '../../multi-search/request'
import { bindQuerySignal, clearQuerySignal } from '../../narsil/internals'
import type { QueryParams } from '../../types/search'
import type { HandlerDeps } from '../deps'
import { parseJsonObject, respondError } from '../handler-utils'
import { encodeQueryResult } from '../query-response'
import { checkQueryShape } from '../query-shape'
import { refusedRegex } from '../regex-policy'
import type { Authorizer, RouteContext } from '../request'
import { requestSignal, responseStopOf, stopResponse } from '../request-signal'
import { sendEncodedJson, sendError } from '../response'
import { validateQuery, withServerQueryLimits } from '../validation'

class AccessRefused extends Error {}

async function permitted(ctx: RouteContext, request: Request, authorize?: Authorizer) {
  let deadline = ctx.accessExpiresAt ?? Infinity
  if (!authorize) return deadline
  if (!ctx.hookContext) throw new NarsilError(ServerErrorCodes.HOOK_ERROR, 'Missing request context')
  for (const name of new Set(request.searches.map(s => s.index))) {
    if (ctx.abort.aborted) throw new AccessRefused()
    const auth = await authorize({ ...ctx.hookContext, path: `/indexes/${encodeURIComponent(name)}/search` })
    if (!auth.allowed) {
      if (ctx.abort.aborted) throw new AccessRefused()
      if (!auth.denial) throw new NarsilError(ServerErrorCodes.HOOK_ERROR, 'The access check failed')
      sendError(ctx.res, auth.denial.status, auth.denial.code, auth.denial.message)
      throw new AccessRefused()
    }
    deadline = Math.min(deadline, auth.expiresAt ?? Infinity)
    requireAccess(ctx, deadline)
  }
  return deadline
}

function requireAccess(ctx: RouteContext, deadline: number) {
  if (ctx.abort.aborted) throw new AccessRefused()
  if (Date.now() >= deadline) {
    sendError(ctx.res, 403, 'FORBIDDEN', 'Access expired')
    throw new AccessRefused()
  }
}

export function multiSearchHandler(deps: HandlerDeps, authorize?: Authorizer) {
  const { engine, limits, allowRegex } = deps
  function checked(query: QueryParams) {
    const shaped = checkQueryShape(query)
    const issue = 'failure' in shaped ? shaped.failure : validateQuery(shaped.query, limits)
    if (issue) throw new NarsilError(issue.code ?? ServerErrorCodes.INVALID_REQUEST, issue.message, issue.details)
    const refused = refusedRegex(query.filters, allowRegex)
    if (refused) throw refused
    return 'query' in shaped ? shaped.query : query
  }
  return async (ctx: RouteContext) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let deadline = Infinity
    const expiry = new AbortController()
    function armExpiry() {
      clearTimeout(timer)
      if (!Number.isFinite(deadline)) return
      const delay = deadline - Date.now()
      if (delay <= 0) {
        stopResponse(ctx.abort)
        expiry.abort()
        return
      }
      timer = setTimeout(armExpiry, Math.min(MAX_EXPIRY_DELAY_MS, Math.ceil(delay)))
      timer.unref()
    }
    try {
      const data = parseJsonObject<Request>(ctx, 'read')
      if (!data) return
      if (!uniqueKeys(ctx.rawBody?.toString('utf8') ?? ''))
        throw new NarsilError(
          ServerErrorCodes.INVALID_JSON,
          'Request contains duplicate keys or exceeds the nesting limit',
        )
      const request = readRequest(data)
      deadline = await permitted(ctx, request, authorize)
      requireAccess(ctx, deadline)
      const signal = AbortSignal.any([requestSignal(ctx.abort), expiry.signal])
      bindSignalStop(signal, responseStopOf(ctx.abort))
      armExpiry()
      let response: unknown
      if (request.mode === 'merged') {
        const { ranking, k, pinned, ...options } = request.merge ?? {}
        const validated = checked(options)
        const depth = validated.hybrid?.depth
        const settings = withServerQueryLimits(
          validated,
          depth === undefined ? limits : { ...limits, maxRerankWindow: Math.min(limits.maxRerankWindow, depth) },
        )
        request.merge = { ...settings, ranking, k, pinned }
        for (const target of request.searches) target.query = checked(target.query)
        const first = request.searches[0].query
        bindQuerySignal(first, signal, async () => {
          requireAccess(ctx, deadline)
          deadline = Math.min(deadline, await permitted(ctx, request, authorize))
          armExpiry()
          requireAccess(ctx, deadline)
        })
        try {
          response = encodeQueryResult(await admit(engine, () => engine.multiQuery(request)))
        } finally {
          clearQuerySignal(first)
        }
      } else {
        const answer = await admit(engine, () =>
          independent(
            request,
            async (index, query) => {
              requireAccess(ctx, deadline)
              const params = withServerQueryLimits(checked(query), limits)
              bindQuerySignal(params, signal)
              try {
                return await engine.query(index, params)
              } finally {
                clearQuerySignal(params)
              }
            },
            signal,
          ),
        )
        response = {
          results: answer.results.map(item =>
            'result' in item ? { index: item.index, result: encodeQueryResult(item.result) } : item,
          ),
        }
      }
      if (ctx.abort.aborted) return
      const payload = encodeJson(response)
      if (Buffer.byteLength(payload) > MAX_RESPONSE_BYTES)
        throw new NarsilError(ErrorCodes.SEARCH_RESPONSE_TOO_LARGE, 'The multi-search response exceeds the byte limit')
      requireAccess(ctx, deadline)
      sendEncodedJson(ctx.res, payload, 200, ctx.abort)
    } catch (error) {
      if (ctx.abort.aborted || error instanceof AccessRefused) return
      if (expiry.signal.aborted || Date.now() >= deadline) sendError(ctx.res, 403, 'FORBIDDEN', 'Access expired')
      else respondError(ctx, error)
    } finally {
      clearTimeout(timer)
    }
  }
}
