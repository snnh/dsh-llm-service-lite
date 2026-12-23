/**
 * Endpoint interrogation for configuration surfaces.
 *
 * Asking a provider what it serves is a configuration-time action over a
 * draft, so the answer is advisory: nothing is stored and nothing is
 * registered — the profile a user saves decides what a route serves.
 *
 * The listing itself belongs to `@snnh/llm-api`, which is protocol-aware in the
 * same way the harness's own discovery seam is: an OpenAI-compatible endpoint
 * lists at `{baseUrl}/models` with a bearer token, an Anthropic Messages
 * endpoint at `{baseUrl}/models` with `x-api-key` and `anthropic-version`. The
 * draft is therefore built into a throwaway library configuration and asked,
 * rather than hand-rolled here — a second copy of that logic is a second place
 * for a dialect to be wrong.
 *
 * @module dsh-llm-service-lite/discovery
 */

import { attributionHeaders, LlmError, type LlmDiscoveredModel } from '@deepseek-ai/dsh-llm'
import { createLLM, type InterfaceType as LibraryInterfaceType } from '@snnh/llm-api'
import { INTERFACE_TYPES, LIBRARY_INTERFACE_TYPES, type ServedInterfaceType } from './config.ts'
import { translateFailure } from './failure.ts'
import { LLM_API_FAMILY } from './runtime.ts'

/** The protocol a draft declares; one of the protocols this plugin carries. */
export interface DiscoverEndpointModelsOptions {
  /**
   * Protocol the draft speaks, spelled the way a profile spells it; omission
   * lists as an OpenAI-compatible endpoint, the dialect almost every gateway
   * speaks.
   */
  readonly api?: string
  /** Static headers the draft declares, so a header-routed gateway answers. */
  readonly headers?: Readonly<Record<string, string>>
}

/** Provider id the throwaway configuration uses; it never reaches a stored route. */
const DRAFT_PROVIDER = 'discovery-draft'

/** Model id the throwaway configuration resolves the provider through. */
const DRAFT_MODEL = 'discovery-draft'

/** The served protocol a draft names, refusing one this plugin does not carry. */
function interfaceTypeOf(api: string | undefined): ServedInterfaceType {
  if (api === undefined) return 'openai-chat-completions'
  const served = INTERFACE_TYPES.find(type => type === api)
  if (served === undefined) {
    throw new LlmError(
      `llm-service-lite: model discovery was asked for protocol "${api}",`
      + ` which is not one of ${INTERFACE_TYPES.join(', ')}`,
      'INVALID_CONFIG',
    )
  }
  return served
}

/**
 * Ask one endpoint which models it serves.
 *
 * @param baseURL - endpoint the draft names.
 * @param apiKey - one-shot credential the draft was tried with, when any.
 * @param signal - caller cancellation.
 * @param options - protocol and static headers of the draft.
 * @returns the advertised models in endpoint order.
 * @throws LlmError when the endpoint answers with a failure or an unusable body.
 */
export async function discoverEndpointModels(
  baseURL: string,
  apiKey?: string,
  signal?: AbortSignal,
  options: DiscoverEndpointModelsOptions = {},
): Promise<readonly LlmDiscoveredModel[]> {
  const interfaceType = interfaceTypeOf(options.api)
  // The library names Gemini's wire differently; the draft translates the
  // protocol exactly as a request path does, so discovery finds the same
  // endpoint the route would call.
  const libraryInterfaceType: LibraryInterfaceType = LIBRARY_INTERFACE_TYPES[interfaceType]
  // Building the draft is the first place a configuration can be refused, so it
  // is inside the same translation the request gets: a provider id the library
  // will not accept is this plugin's `INVALID_CONFIG`, not a bare library error.
  let llm: ReturnType<typeof createLLM>
  try {
    llm = createLLM({
      version: 1,
      providers: [{
        id: DRAFT_PROVIDER,
        interfaceType: libraryInterfaceType,
        baseUrl: baseURL,
        // Attribution is part of the harness contract for every provider
        // request, and the draft's own headers may override it.
        headers: { ...attributionHeaders(), ...options.headers },
        ...apiKey === undefined || apiKey.length === 0 ? {} : { apiKey },
      }],
      // The library resolves a family for every declared model, and a model
      // that reaches none refuses the listing; the draft binds the one family a
      // route declares. See `LLM_API_FAMILY`.
      families: [{ id: LLM_API_FAMILY }],
      models: [{ id: DRAFT_MODEL, provider: DRAFT_PROVIDER, family: LLM_API_FAMILY }],
    })
  } catch (error) {
    throw translateFailure(error, DRAFT_PROVIDER)
  }
  try {
    const candidates = await raceAbort(llm.discover(DRAFT_PROVIDER), signal)
    return candidates.map(candidate => ({
      id: candidate.id,
      ...candidate.name === undefined ? {} : { name: candidate.name },
      ...candidate.contextWindow === undefined ? {} : { contextWindow: candidate.contextWindow },
      ...candidate.maxOutput === undefined ? {} : { maxTokens: candidate.maxOutput },
    }))
  } catch (error) {
    throw unreadableListing(translateFailure(error, DRAFT_PROVIDER))
  }
}

/**
 * Codes that mean the endpoint answered with something unreadable rather than
 * with a refusal the operator can act on.
 *
 * The library reports an unparseable body as `TRANSPORT` and an unreachable
 * endpoint the same way, while the harness names this operation's own failure
 * `DISCOVERY_FAILED`; keeping the specific code is what lets a settings surface
 * say "the endpoint could not be read" instead of "the transport failed".
 * A failure that carries a status is the endpoint's own answer and keeps the
 * code it earned.
 */
const UNREADABLE_LISTING: readonly string[] = ['TRANSPORT', 'UNKNOWN', 'INVALID_REQUEST']

/**
 * Restate an unreadable listing as the harness's discovery failure.
 * @param failure - the translated failure.
 * @returns the failure, or its `DISCOVERY_FAILED` restatement.
 */
function unreadableListing(failure: LlmError): LlmError {
  if (failure.failure.status !== undefined) return failure
  if (!UNREADABLE_LISTING.includes(failure.code)) return failure
  return new LlmError(
    `llm-service-lite: the model listing could not be read: ${failure.message}`,
    'DISCOVERY_FAILED',
    { cause: failure },
  )
}

/** How long one interrogation may take before the caller is told it timed out. */
const DISCOVERY_TIMEOUT_MS = 15_000

/**
 * Settle one library promise, or fail as soon as the caller cancels or the
 * interrogation runs past its ceiling.
 *
 * The library's discovery call takes no signal, so cancellation is observed
 * here: the caller's turn must not wait on an endpoint it already abandoned,
 * and an endpoint that never answers is given up on instead of holding the
 * caller forever. The underlying request still settles in the background and
 * its outcome is observed rather than left as an unhandled rejection.
 *
 * @param work - the library call.
 * @param signal - caller cancellation.
 * @returns the call's result.
 * @throws LlmError `ABORTED` when the caller cancelled first, `TIMEOUT` when the ceiling passed.
 */
function raceAbort<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (settle: () => void): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      settle()
    }
    const onAbort = (): void => {
      finish(() => { reject(new LlmError('llm-service-lite: model discovery was cancelled', 'ABORTED')) })
    }
    if (signal?.aborted === true) {
      onAbort()
    } else {
      signal?.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => {
        finish(() => {
          reject(new LlmError(
            `llm-service-lite: model discovery timed out after ${String(DISCOVERY_TIMEOUT_MS)} ms`,
            'TIMEOUT',
          ))
        })
      }, DISCOVERY_TIMEOUT_MS)
      timer.unref()
    }
    // Attached even when the caller already cancelled or the timer fired: the
    // library request outlives this promise, and its settlement has to stay
    // observed so it cannot surface as an unhandled rejection.
    work.then(
      (value) => { finish(() => { resolve(value) }) },
      (error: unknown) => { finish(() => { reject(error) }) },
    )
  })
}

/** One endpoint spelled the way a comparison wants it: parsed and unslashed. */
function endpointKey(value: string): string {
  const trimmed = value.trim()
  const parse = (text: string): string => text.endsWith('/') ? text.slice(0, -1) : text
  try {
    return parse(new URL(trimmed).href)
  } catch (_invalidUrl) {
    return parse(trimmed)
  }
}

/**
 * Whether two endpoint spellings name the same address.
 *
 * This is what decides whose facts a discovery draft may use. A configuration
 * surface interrogates the endpoint the user is editing, which may be a host
 * this deployment never described; the route's stored headers and its
 * credential belong to the endpoint the route *declares*, and sending them
 * elsewhere would let an edit redirect a secret the route never vouched for.
 * @param left - one endpoint, as a profile or a draft spells it.
 * @param right - the other endpoint.
 * @returns true when both name the same endpoint.
 */
export function sameEndpoint(left: string, right: string): boolean {
  return endpointKey(left) === endpointKey(right)
}
