/**
 * One `@snnh/llm-api` runtime per provider route.
 *
 * The library owns the wires: request bodies, authentication, retries, SSE
 * framing, error classification, and model discovery. This module owns the
 * translation of one resolved profile into the library's configuration and the
 * lifetime of the instance that configuration produces, so the adapter above it
 * only ever speaks two vocabularies — the harness message vocabulary and the
 * library's unified event stream.
 *
 * Two deliberate choices are visible here:
 *
 * - **Admission is not duplicated.** The library can queue per provider, but its
 *   queue is not abortable; this plugin holds each route to `maxConcurrent` with
 *   its own limiter, which is, so the library is told to admit every call.
 * - **Retries are not duplicated.** A provider retry policy belongs to the
 *   harness recovery layer (`providerRetryPolicy`), which repeats the whole
 *   stream. The library's own retry loop would repeat a request under a caller
 *   that already knows how, so it is capped at one attempt.
 *
 * @module dsh-llm-service-lite/runtime
 */

import { attributionHeaders, LlmError } from '@deepseek-ai/dsh-llm'
import { createLLM } from '@snnh/llm-api'
import type { Capabilities, LLM, LLMConfig, ModelConfig, ProviderConfig } from '@snnh/llm-api'
import { LIBRARY_INTERFACE_TYPES } from './config.ts'
import { anthropicMaxTokensOf } from './model-defaults.ts'
import type { ResolvedOwcModel, ResolvedOwcProviderProfile } from './profiles.ts'

/**
 * The library's capabilities for one model, from the profile's declaration.
 *
 * `reasoningContent` is the library's switch for *replaying* `reasoning_content`,
 * which is what this plugin's `replayReasoning` states after the family
 * defaults are applied; the profile's own `reasoningContent` states the weaker
 * fact that the endpoint returns it, which the library has no separate field
 * for.
 *
 * @param profile - the route the model belongs to.
 * @param model - one resolved model.
 * @returns the library's capability declaration.
 */
function capabilitiesOf(
  profile: ResolvedOwcProviderProfile,
  model: ResolvedOwcModel,
): Capabilities {
  return {
    modalities: [...model.modalities],
    tools: model.tools,
    effort: [...model.effort],
    // A model that declares no thinking *modes* states nothing about the
    // switch, so the library is not told it accepts none: an empty list would
    // make every effort-bearing request fail the mode check, and an effort
    // level is itself the reason the request carries one.
    ...model.thinking.length === 0 ? {} : { thinking: [...model.thinking] },
    ...model.thinkingStyle === undefined ? {} : { thinkingStyle: model.thinkingStyle },
    reasoningContent: model.replayReasoning,
    responsesEncryptedReplay: model.encryptedReplay,
    // A route that declared how it reads mid-conversation tool changes is the
    // only one the harness marks tools deferred for; the library refuses a
    // deferred declaration without this flag.
    ...model.toolUpdate === undefined ? {} : { deferLoading: true },
    // Anthropic's per-message reasoning depth travels as `output_config.effort`
    // only for a model whose profile declares effort levels at all.
    ...profile.interfaceType === 'anthropic-messages' && model.effort.length > 0
      ? { outputConfigEffort: true }
      : {},
  }
}

/**
 * The one family every route declares, and every model of it binds to.
 *
 * A family groups models that share a wire, an endpoint, and a set of defaults.
 * A route here already is that group — the provider states the wire and the
 * endpoint, and each model states its own capacities — so the family itself
 * declares nothing and nothing is inherited from it.
 *
 * Binding every model to it says which group the route is in, and keeps the
 * library from reporting a model that resolves through its provider alone —
 * a warning rather than an error since 0.3.1, but one a route that knows its own
 * shape has no reason to produce.
 */
export const LLM_API_FAMILY = 'default'

/**
 * One model as the library declares it.
 *
 * The output cap the library sends when a caller states none is whatever the
 * profile declared, else the number the wire itself requires: the family's
 * documented cap on Messages, the model's declared capacity on Responses. A
 * chat-completions request that asked for no cap still sends none, so an
 * endpoint that defaults its own ceiling keeps it.
 *
 * @param profile - the route the model belongs to.
 * @param model - one resolved model.
 * @returns the library's model entry.
 */
function modelConfigOf(profile: ResolvedOwcProviderProfile, model: ResolvedOwcModel): ModelConfig {
  const defaultMaxTokens = model.defaults.maxTokens
    // Two wires require an output cap on every request: Messages takes the
    // family's documented cap, and Responses takes the model's own capacity —
    // the same two numbers this plugin's own wires sent. Chat-completions
    // states none, so an endpoint that defaults its own ceiling keeps it.
    ?? (profile.interfaceType === 'anthropic-messages'
      ? anthropicMaxTokensOf(model.id)
      : profile.interfaceType === 'openai-responses' ? model.maxTokens : undefined)
  return {
    id: model.id,
    upstream: model.id,
    // The route's single family; see `LLM_API_FAMILY`. A model that also names
    // its provider stays unambiguous under it.
    family: LLM_API_FAMILY,
    contextWindow: model.contextWindow,
    maxOutput: model.maxTokens,
    defaults: {
      // A profile's request defaults are what this model sends when the caller
      // states none — the whole point of declaring them — so the library is told
      // to apply them rather than to treat them as advisory. Its own default is
      // to send only what the caller stated.
      apply: true,
      ...model.defaults.temperature === undefined ? {} : { temperature: model.defaults.temperature },
      ...model.defaults.topP === undefined ? {} : { topP: model.defaults.topP },
      ...model.defaults.topK === undefined ? {} : { topK: model.defaults.topK },
      ...defaultMaxTokens === undefined ? {} : { maxTokens: defaultMaxTokens },
    },
    capabilities: capabilitiesOf(profile, model),
  }
}

/**
 * The static headers every request of one route carries: the harness's own
 * attribution, then the profile's, then the Bearer spelling of a Messages
 * credential.
 *
 * A Messages endpoint authenticates with `x-api-key`, which the library writes
 * itself, while an Anthropic-compatible gateway may look for
 * `Authorization: Bearer` instead; both spellings travel so either endpoint
 * resolves the same credential. The profile's own headers come first so a
 * deployment that states one of them keeps it.
 *
 * @param profile - the route being described.
 * @param apiKey - the credential resolved for this instance, when it has one.
 * @returns headers for the library's provider entry.
 */
function headersOf(profile: ResolvedOwcProviderProfile, apiKey: string | undefined): Record<string, string> {
  return {
    ...attributionHeaders(),
    ...profile.headers,
    ...profile.interfaceType === 'anthropic-messages' && apiKey !== undefined && apiKey.length > 0
      ? { authorization: `Bearer ${apiKey}` }
      : {},
  }
}

/**
 * The library configuration for one route.
 *
 * `streamIdleTimeoutMs: 0` disables the library's own idle watchdog: the adapter
 * wraps every stream in the harness watchdog instead, which reports `TIMEOUT`
 * in the harness vocabulary and stops pulsing on data frames only.
 *
 * @param profile - the route being described.
 * @param apiKey - the credential resolved for this instance, when it has one.
 * @returns a complete, valid library configuration.
 */
export function llmApiConfigOf(profile: ResolvedOwcProviderProfile, apiKey: string | undefined): LLMConfig {
  const provider: ProviderConfig = {
    id: profile.provider,
    // The vocabulary this adapter publishes and the vocabulary the library
    // reads differ for Gemini; the mapping beside `INTERFACE_TYPES` is the one
    // place that difference is stated.
    interfaceType: LIBRARY_INTERFACE_TYPES[profile.interfaceType],
    displayName: profile.displayName,
    baseUrl: profile.baseURL,
    headers: headersOf(profile, apiKey),
    ...apiKey === undefined || apiKey.length === 0 ? {} : { apiKey },
    caching: profile.promptCaching ? 'explicit' : 'auto',
    includeUsage: profile.includeUsage,
    ...Object.keys(profile.extraBody).length === 0 ? {} : { extraBody: { ...profile.extraBody } },
    // Admission is this plugin's limiter (abortable), so the library is left
    // with no queue of its own: `maxConcurrent` is omitted rather than set.
    // The harness watchdog owns idle detection; see the note above.
    streamIdleTimeoutMs: 0,
    // A connect attempt gets the same patience the route declared for an idle
    // stream — one number for "how long may this endpoint stay silent" — rounded
    // up because the library validates a positive integer.
    connectTimeoutMs: Math.max(1, Math.ceil(profile.streamIdleTimeoutMs)),
    // The harness recovery layer owns retries; one attempt here, never two layers.
    retry: { maxAttempts: 1 },
  }
  return {
    version: 1,
    providers: [provider],
    // The family every model of this route binds to; see `LLM_API_FAMILY`.
    families: [{ id: LLM_API_FAMILY }],
    models: profile.models.map(model => modelConfigOf(profile, model)),
  }
}

/**
 * On-demand model declarations one live route instance may accumulate beyond
 * the models its profile lists. A profile may leave its list empty and serve
 * any id a session names, but each new id rewrites the library configuration
 * and stays for the instance's lifetime, so an unbounded stream of ids would
 * grow without limit; past this cap the id must be declared in the profile.
 */
const MAX_DECLARED_MODELS = 128

/** One live route instance and the configuration it currently serves. */
interface RouteInstance {
  /** Credential the instance was built with. */
  readonly apiKey: string | undefined
  /** The library instance. */
  readonly llm: LLM
  /** Configuration the instance currently serves; rewritten when a model is added. */
  config: LLMConfig
  /** Model ids the configuration already declares. */
  readonly declared: Set<string>
}

/**
 * Declare one resolved model on a live instance, once.
 * @param instance - the route instance to extend.
 * @param profile - the route the model belongs to.
 * @param model - the model this call resolved.
 * @throws LlmError `INVALID_CONFIG` when the library refuses the extended configuration.
 */
function declare(instance: RouteInstance, profile: ResolvedOwcProviderProfile, model: ResolvedOwcModel): void {
  if (instance.declared.has(model.id)) return
  if (instance.declared.size >= profile.models.length + MAX_DECLARED_MODELS) {
    throw new LlmError(
      `llm-service-lite: provider "${profile.provider}" has already declared ${String(MAX_DECLARED_MODELS)}`
      + ` on-demand models; list model "${model.id}" in the profile to serve it`,
      'INVALID_CONFIG',
    )
  }
  const config: LLMConfig = {
    ...instance.config,
    models: [...instance.config.models ?? [], modelConfigOf(profile, model)],
  }
  const result = instance.llm.apply(config)
  if (!result.ok) {
    throw new LlmError(
      `llm-service-lite: provider "${profile.provider}" cannot serve model "${model.id}": `
      + result.diagnostics.map(diagnostic => `${diagnostic.path}: ${diagnostic.message}`).join('; '),
      'INVALID_CONFIG',
    )
  }
  instance.config = config
  instance.declared.add(model.id)
}

/**
 * What the runtime needs to build an instance.
 *
 * `fetch` exists for tests and for hosts that install a transport of their own:
 * the library takes it through `CreateOptions` and uses it for every request of
 * the instance it builds.
 */
interface LlmApiRuntimeOptions {
  /** Transport override handed to every instance. */
  readonly fetch?: typeof fetch
}

/**
 * The live library instances, one per route and credential.
 *
 * A profile object is already memoized by the plugin's configuration layer, so
 * its identity answers "did the route change?" without re-serializing it; the
 * resolved credential is compared by value because a profile keeps its
 * reference while the stored secret behind it rotates.
 */
export class LlmApiRuntime {
  /** The instance last built for each resolved profile, with the route facts it carries. */
  private readonly instances = new WeakMap<ResolvedOwcProviderProfile, RouteInstance>()

  /** @param options - transport override for every instance this runtime builds. */
  constructor(private readonly options: LlmApiRuntimeOptions = {}) {}

  /**
   * The library instance serving one route under one credential.
   *
   * A profile may leave its model list empty — a deployment describes an
   * endpoint and lets the family table answer for whatever id a session names.
   * The library has no such fallback of its own, so the model this call resolved
   * is declared before the call: the same facts this adapter reports through
   * `resolveModel`, so the library's capability checks and request defaults act
   * on exactly what the harness advertised.
   *
   * @param profile - resolved route.
   * @param apiKey - credential resolved for this call, when the route authenticates.
   * @param model - the model this call resolved, declared on demand when the profile omits it.
   * @returns a live instance, built once per profile-and-credential pair.
   * @throws LlmError `INVALID_CONFIG` when the library refuses the declared model.
   */
  instanceFor(
    profile: ResolvedOwcProviderProfile,
    apiKey: string | undefined,
    model?: ResolvedOwcModel,
  ): LLM {
    const current = this.instances.get(profile)
    const instance = current !== undefined && current.apiKey === apiKey
      ? current
      : this.build(profile, apiKey)
    if (model !== undefined) declare(instance, profile, model)
    return instance.llm
  }

  /** Build and remember one route instance. */
  private build(profile: ResolvedOwcProviderProfile, apiKey: string | undefined): RouteInstance {
    const config = llmApiConfigOf(profile, apiKey)
    const instance: RouteInstance = {
      apiKey,
      llm: createLLM(config, this.createOptions()),
      config,
      declared: new Set((config.models ?? []).map(entry => entry.id)),
    }
    this.instances.set(profile, instance)
    return instance
  }

  /** The library options every instance of this runtime is built with. */
  private createOptions(): { fetch?: typeof fetch } {
    return this.options.fetch === undefined ? {} : { fetch: this.options.fetch }
  }
}
