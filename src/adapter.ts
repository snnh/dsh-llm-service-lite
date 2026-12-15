/**
 * The harness adapter: one instance serving every configured route.
 *
 * The wires themselves belong to `@snnh/llm-api`; this class owns what the
 * harness seam asks of an adapter and what a durable session needs around a
 * call:
 *
 * - **Route facts** — display metadata, the catalog the profile declares, the
 *   provider's retry policy, and the image projection the request will apply.
 * - **Admission** — one abortable queue per route, so a swarm queues instead of
 *   discovering the endpoint's limit as a wave of 429s.
 * - **Time** — an idle watchdog that reports `TIMEOUT` in the harness
 *   vocabulary and stops pulsing on frames the endpoint actually sends.
 * - **Freezing** — a call captures its route before its first await, so a
 *   configuration change mid-call cannot swap the endpoint or the capabilities
 *   under a request that already started.
 *
 * @module dsh-llm-service-lite/adapter
 */

import { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import type {
  GenerateOptions,
  LlmImageRequestPricing,
  LlmModelInfo,
  LlmResolvedModelInfo,
  PreparedAdapterCall,
  ResolvedRetryPolicy,
  StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { idleWatchdog, timeoutOf } from '@deepseek-ai/dsh-timeout'
import type { AttachmentStore, ImageAttachmentRef, ImageRequestTarget } from '@deepseek-ai/dsh-attachment'
import { imageRequestPricing, prepareRequestImages, requestImageTarget } from './images.ts'
import { translateFailure } from './failure.ts'
import { ConcurrencyLimiter } from './limiter.ts'
import { catalogModels, resolvedModelInfo } from './models.ts'
import { modelOf, type ResolvedOwcProviderProfile } from './profiles.ts'
import { chatRequestOf } from './request.ts'
import type { LlmApiRuntime } from './runtime.ts'
import { PrefixReuseLedger } from './reuse.ts'
import { translateStream } from './stream.ts'

/** Timeout code stamped on this adapter's idle watchdog. */
const IDLE_CODE = 'LLM_SERVICE_LITE_STREAM_IDLE'

/** What the adapter needs from its plugin, all read per operation. */
export interface OwcProfilesAdapterOptions {
  /** Current resolved profiles, by route name. */
  readonly profiles: () => ReadonlyMap<string, ResolvedOwcProviderProfile>
  /** The stable admission limiter for one route, tuned to the ceiling the profile states. */
  readonly limiter: (provider: string, maxConcurrent: number) => ConcurrencyLimiter
  /** Resolve one route's credential, or nothing for an unauthenticated route. */
  readonly resolveApiKey: (profile: ResolvedOwcProviderProfile) => Promise<string | undefined>
  /** The mounted attachment provider, read per request; absent refuses image input. */
  readonly resolveAttachments?: () => AttachmentStore | undefined
  /** The library instances that carry the calls. */
  readonly runtime: LlmApiRuntime
  /**
   * Where each turn's prefix reuse is counted; a plugin passes its own so the
   * figures it publishes to other plugins are the ones this adapter records.
   */
  readonly reuse?: PrefixReuseLedger
}

/** One route's facts, or a refusal naming the route a configuration no longer declares. */
function requireProfile(
  profiles: ReadonlyMap<string, ResolvedOwcProviderProfile>,
  provider: string,
): ResolvedOwcProviderProfile {
  const profile = profiles.get(provider)
  if (profile === undefined) {
    throw new LlmError(
      `llm-service-lite: provider route "${provider}" is not configured`,
      'INVALID_CONFIG',
    )
  }
  return profile
}

/** One adapter instance for every configured provider route. */
export class OwcProfilesAdapter extends LlmAdapter {
  /**
   * @param dependencies - live profile, limiter, credential, and runtime resolution.
   */
  constructor(private readonly dependencies: OwcProfilesAdapterOptions) {
    super()
    this.reuse = dependencies.reuse ?? new PrefixReuseLedger()
  }

  /**
   * Prefix reuse of every turn this adapter has streamed, per route and model.
   * A caller reads `of()` for one route or `snapshot()` for all of them.
   */
  readonly reuse: PrefixReuseLedger

  /**
   * The route's display facts. A route the configuration no longer declares
   * still names itself, so a selection surface holding a stale name reads a
   * usable entry rather than nothing.
   */
  override providerInfo(provider: string): { id: string; name: string } {
    const profile = this.dependencies.profiles().get(provider)
    return { id: provider, name: profile?.displayName ?? provider }
  }

  /** The retry policy the route's profile declared, executed by the recovery layer. */
  override providerRetryPolicy(provider: string): ResolvedRetryPolicy | undefined {
    return this.dependencies.profiles().get(provider)?.retryPolicy
  }

  /** The models the route declares, in configuration order; a removed route serves none. */
  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const profile = this.dependencies.profiles().get(provider)
    return Promise.resolve(profile === undefined ? [] : catalogModels(profile))
  }

  /**
   * Price one model's surface images the way its endpoint charges for them.
   *
   * The token meter asks synchronously, so this reads only the resolved profile
   * and the request target the adapter would ask the attachment provider for.
   * A route that declared no accounting answers `undefined`, which keeps the
   * meter's structural heuristic: a price this adapter made up would be worse
   * than an estimate the meter already labels as one.
   */
  override imageRequestPricing(provider: string, model: string): LlmImageRequestPricing | undefined {
    const profile = this.dependencies.profiles().get(provider)
    if (profile === undefined) return undefined
    return imageRequestPricing(modelOf(profile, model))
  }

  /**
   * Report the exact request-image projection this adapter serializes: the
   * route's declared pixel budget, the adapter's long-edge cap, and the model's
   * encoded-byte target.
   *
   * The seam asks synchronously and without I/O, and its consumers include the
   * CUA screenshot pipeline, which derives the coordinate space it maps model
   * input back into from this answer. Reporting the normalized image instead
   * (the base-class default) would describe a projection the endpoint never
   * receives, so the dimensions a model reasons about and the dimensions it is
   * sent would disagree.
   */
  override imageRequestTarget(provider: string, model: string, image: ImageAttachmentRef): ImageRequestTarget {
    const profile = requireProfile(this.dependencies.profiles(), provider)
    return requestImageTarget(modelOf(profile, model), image)
  }

  override resolveModel(provider: string, model: string, _signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    // The refusal is a rejection rather than a synchronous throw: a route a
    // configuration no longer declares fails the caller's promise, which is
    // what every other adapter failure looks like on this seam.
    return Promise.resolve().then(() => resolvedModelInfo(requireProfile(this.dependencies.profiles(), provider), model))
  }

  override prepareCall(provider: string, model: string, _signal?: AbortSignal): Promise<PreparedAdapterCall> {
    return Promise.resolve().then(() => {
      const profile = requireProfile(this.dependencies.profiles(), provider)
      return {
        model: resolvedModelInfo(profile, model),
        stream: options => this.generate(options, profile),
      }
    })
  }

  /**
   * Stream one call. The generator resolves the route when it is first
   * iterated, so an unconfigured route surfaces as a stream failure the
   * harness normalizes rather than as a synchronous throw here.
   */
  stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    return this.generate(options)
  }

  /**
   * Run one request under its route's admission slot and idle watchdog.
   * The route resolution happens inside the generator, so an unconfigured
   * route surfaces as a stream failure the runtime normalizes rather than as
   * a synchronous throw from `stream()`.
   */
  private async * generate(
    options: GenerateOptions,
    captured?: ResolvedOwcProviderProfile,
  ): AsyncGenerator<StreamChunk> {
    const profile = captured ?? requireProfile(this.dependencies.profiles(), options.provider)
    const consumer = new AbortController()
    const signal = options.signal === undefined ? consumer.signal : AbortSignal.any([consumer.signal, options.signal])
    using watchdog = idleWatchdog(signal, profile.streamIdleTimeoutMs, IDLE_CODE)
    let iterator: AsyncIterable<StreamChunk> | undefined
    let lease: Awaited<ReturnType<ConcurrencyLimiter['acquire']>> | undefined
    try {
      lease = await this.dependencies.limiter(profile.provider, profile.maxConcurrent).acquire(signal)
      iterator = this.request(options, profile, watchdog.signal, () => { watchdog.pulse() })
      const chunks = iterator[Symbol.asyncIterator]()
      while (true) {
        const next = await watchdog.next(chunks)
        if (next.done) return
        yield next.value
      }
    } catch (error) {
      if (timeoutOf(watchdog.signal, IDLE_CODE) !== undefined) {
        throw new LlmError(
          `llm-service-lite: provider "${profile.provider}" stream idle timeout`,
          'TIMEOUT',
          { cause: error },
        )
      }
      throw failureFor(error, profile, options)
    } finally {
      // Teardown precedes the handoff: the queue exists so a route never sees
      // more than `maxConcurrent` requests, and a slot released while its
      // socket is still open would let the next request overlap the one it was
      // queued behind.
      consumer.abort()
      // The abort above owns socket teardown. A demand the idle watchdog
      // abandoned can stay pending forever (a transport may drop the error of
      // an aborted in-flight body read), and awaiting that drain would re-hang a
      // settled outcome, so the iterator is closed without being awaited.
      if (iterator !== undefined) void iterator[Symbol.asyncIterator]().return?.(undefined)?.catch(() => {})
      lease?.release()
    }
  }

  /** Resolve the route, prepare its images, and carry the library's stream. */
  private async * request(
    options: GenerateOptions,
    profile: ResolvedOwcProviderProfile,
    signal: AbortSignal,
    activity: () => void,
  ): AsyncGenerator<StreamChunk> {
    signal.throwIfAborted()
    const model = modelOf(profile, options.model)
    const apiKey = await this.dependencies.resolveApiKey(profile)
    // Images are read and sized before the credential is used: an unserviceable
    // image request must fail without the endpoint seeing a partial call.
    const versions = await prepareRequestImages(
      model, options.messages, this.dependencies.resolveAttachments?.(), profile.imageRequestBudget, signal,
    )
    signal.throwIfAborted()
    const llm = this.dependencies.runtime.instanceFor(profile, apiKey, model)
    const request = chatRequestOf(options, profile, model, versions, signal)
    const events = llm.chatStream(request, { signal, onRawEvent: () => { activity() } })
    for await (const chunk of translateStream(events, { provider: profile.provider, interfaceType: profile.interfaceType })) {
      if (chunk.type === 'usage') this.reuse.record(profile.provider, model.id, chunk.usage)
      yield chunk
    }
  }
}

/**
 * The harness failure one thrown value becomes, with the caller's own abort
 * reported as itself rather than as a provider fault.
 */
function failureFor(
  error: unknown,
  profile: ResolvedOwcProviderProfile,
  options: GenerateOptions,
): LlmError {
  return translateFailure(error, profile.provider, options.signal?.aborted === true)
}
