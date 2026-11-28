/**
 * Translation of `@snnh/llm-api` failures into the harness taxonomy.
 *
 * The library classifies a failure at the provider boundary — it knows the HTTP
 * status, the retry hint, and whether the wire or the request was at fault —
 * while the harness routes on its own stable codes and lets the agent's
 * recovery layer decide what to repeat. The two vocabularies overlap, but they
 * are not the same one, and two of the differences decide behaviour:
 *
 * - the library folds a provider rate limit into `QUOTA`, while the harness
 *   separates a retryable `RATE_LIMIT` from a terminal `QUOTA`; and
 * - the library recognises an oversized prompt only by a narrow set of
 *   wordings, while the harness's `CONTEXT_WINDOW_EXCEEDED` is what makes
 *   compaction run and retry instead of the turn failing for good.
 *
 * This module therefore classifies from the facts the library exposes (status,
 * code, and message) rather than trusting its code alone, and it keeps the
 * provider's own retry hint beside the result.
 *
 * @module dsh-llm-service-lite/failure
 */

import {
  isContextWindowExceededError,
  isQuotaExceededError,
  LlmError,
  type BuiltinLlmFailureCode,
} from '@deepseek-ai/dsh-llm'
import { isLLMError, type LLMError } from '@snnh/llm-api'

/**
 * Provider wordings the shared harness classifiers do not cover.
 *
 * The harness's `isContextWindowExceededError` deliberately matches the
 * provider-neutral phrasings ("maximum context length", "too long for this
 * model/context"). Anthropic spells the same condition as
 * `prompt is too long: 208310 tokens > 200000 maximum` and its request
 * byte-size limit as `request_too_large`; neither contains the word "context".
 * Missing them would leave the compaction recovery path unreachable on a
 * Messages route.
 */
const PROVIDER_CONTEXT_OVERFLOW =
  /prompt (?:is )?too long|request_too_large|input is too long for (?:the )?requested model/iu

/** Anthropic spells an exhausted account balance this way; the shared quota patterns do not. */
const PROVIDER_QUOTA_EXHAUSTED = /credit balance is too low/iu

/**
 * The library's wording for a tool call whose streamed arguments never became
 * valid JSON.
 *
 * All three wires raise it the same way, and the harness has a code of its own
 * for it — one its default retry policy repeats — because a truncated argument
 * stream is worth one more attempt rather than a failed turn. The library
 * reports it as a rejected request, which the harness treats as terminal, so it
 * is split back out here.
 */
const TOOL_ARGUMENTS_UNPARSEABLE = /参数不是合法 JSON/iu

/**
 * Classify one failure by the status, code, and message the library reported.
 * @param status - HTTP status the provider returned, when the failure carried one.
 * @param code - the library's own code.
 * @param detail - the library's message, which usually contains the provider's own.
 * @returns the harness code.
 */
function codeOf(status: number | undefined, code: string, detail: string): BuiltinLlmFailureCode {
  if (status === 401 || status === 403) return 'AUTH'
  if (isQuotaExceededError(detail) || PROVIDER_QUOTA_EXHAUSTED.test(detail) || status === 402) return 'QUOTA'
  if (isContextWindowExceededError(detail) || PROVIDER_CONTEXT_OVERFLOW.test(detail)) return 'CONTEXT_WINDOW_EXCEEDED'
  if (status === 408 || status === 502 || status === 504) return 'TRANSPORT'
  // A provider rate limit is worth repeating; the library calls it `QUOTA`,
  // which the recovery layer reads as terminal, so it is split back out here.
  if (status === 429) return 'RATE_LIMIT'
  if (status === 529 || (status !== undefined && status >= 500)) return 'SERVER'
  if (status === 400 || status === 404 || status === 409 || status === 413 || status === 422) return 'INVALID_REQUEST'
  if (status !== undefined) return `HTTP_${status}`

  // No status: the failure happened before a response existed, or arrived in
  // band. The library's own code is accurate for those it raises itself.
  if (code === 'INVALID_REQUEST' && TOOL_ARGUMENTS_UNPARSEABLE.test(detail)) return 'INVALID_TOOL_ARGUMENTS'
  switch (code) {
    case 'ABORTED': return 'ABORTED'
    case 'MISSING_CREDENTIAL': return 'MISSING_CREDENTIAL'
    case 'INVALID_CONFIG': return 'INVALID_CONFIG'
    case 'UNKNOWN_MODEL': return 'UNKNOWN_MODEL'
    case 'EMPTY_RESPONSE': return 'EMPTY_RESPONSE'
    case 'UNSUPPORTED_FEATURE': return 'UNSUPPORTED_OPTION'
    case 'QUOTA': return 'QUOTA'
    case 'CONTEXT_WINDOW_EXCEEDED': return 'CONTEXT_WINDOW_EXCEEDED'
    case 'TRANSPORT': return 'TRANSPORT'
    case 'INVALID_REQUEST':
    default:
      break
  }
  if (/rate[_-]?limit|too many requests/iu.test(detail)) return 'RATE_LIMIT'
  if (/authentication|permission|unauthor/iu.test(detail)) return 'AUTH'
  if (/invalid[_-]?request|bad request/iu.test(detail)) return 'INVALID_REQUEST'
  return code === 'INVALID_REQUEST' ? 'INVALID_REQUEST' : 'UNKNOWN'
}

/**
 * Rewrite one failure in the harness vocabulary.
 *
 * A cause that is already an `LlmError` passes through unchanged: the harness
 * raised it (a missing credential, an image budget refusal) and re-wrapping it
 * would replace a routed code with a guess. Everything else is rebuilt with the
 * provider's status and retry hint carried across, so a recovery policy can
 * still honour them.
 *
 * @param error - whatever a call or stream raised.
 * @param provider - route name, prefixed to the message when the library did not name one.
 * @param aborted - whether the caller's own signal was aborted.
 * @returns the failure as the harness sees it.
 */
export function translateFailure(error: unknown, provider?: string, aborted = false): LlmError {
  if (error instanceof LlmError) return error
  if (aborted) {
    return new LlmError(
      `llm-service-lite: request to provider "${provider ?? 'unknown'}" was aborted`,
      'ABORTED',
      { cause: error },
    )
  }
  if (isLLMError(error)) {
    const options: ConstructorParameters<typeof LlmError>[2] = { cause: error }
    if (error.status !== undefined) options.status = error.status
    if (error.retryAfterMs !== undefined) options.providerRetryAfterMs = error.retryAfterMs
    const route = error.provider ?? provider ?? 'unknown'
    return new LlmError(
      `llm-service-lite: provider "${route}": ${error.message}`,
      codeOf(error.status, error.code, error.message),
      options,
    )
  }
  return new LlmError(
    `llm-service-lite: provider "${provider ?? 'unknown'}" failed: ${error instanceof Error ? error.message : String(error)}`,
    'UNKNOWN',
    { cause: error },
  )
}

/**
 * One failure the library reported in-band, as the harness reads it.
 *
 * A stream that ends on an `error` event did not throw, so the failure is the
 * event's own object; this is the same translation the thrown path uses.
 *
 * @param error - the failure carried by the event.
 * @param provider - route name, prefixed to the message.
 * @returns the failure as the harness sees it.
 */
export function failureOf(error: LLMError, provider: string): LlmError {
  return translateFailure(error, provider)
}
