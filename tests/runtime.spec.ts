/**
 * One library configuration per resolved route: the facts a profile declares,
 * the caps each wire requires, and the instance lifetime a credential change
 * ends.
 *
 * The library's own request building is covered by its suite; what these cases
 * pin is the configuration this plugin hands it — the numbers a wire would
 * otherwise have to invent, and the model a profile describing only its family
 * still has to serve.
 */
import { describe, expect, it } from 'vitest'
import { createLLM } from '@snnh/llm-api'
import type { LLMConfig } from '@snnh/llm-api'
import { modelOf, resolveProfiles, type ResolvedOwcProviderProfile } from '../src/profiles.ts'
import type { ServedInterfaceType } from '../src/config.ts'
import { LLM_API_FAMILY, LlmApiRuntime, llmApiConfigOf } from '../src/runtime.ts'

/** One resolved route, with the overrides a case needs. */
function profileOf(
  overrides: Record<string, unknown> = {},
  provider: ServedInterfaceType = 'openai-chat-completions',
): ResolvedOwcProviderProfile {
  const resolved = resolveProfiles({
    gateway: { interfaceType: provider, baseURL: 'https://gateway.test/v1', models: [{ id: 'm' }], ...overrides },
  }).get('gateway')
  if (resolved === undefined) throw new Error('the route did not resolve')
  return resolved
}

/** The single provider entry of one built configuration. */
function providerOf(config: LLMConfig): NonNullable<LLMConfig['providers']>[number] {
  const [provider] = config.providers ?? []
  if (provider === undefined) throw new Error('the configuration declares no provider')
  return provider
}

/** The model entry of one built configuration, by id. */
function modelEntryOf(config: LLMConfig, id: string): NonNullable<LLMConfig['models']>[number] {
  const entry = (config.models ?? []).find(candidate => candidate.id === id)
  if (entry === undefined) throw new Error(`the configuration declares no model "${id}"`)
  return entry
}

describe('route facts', () => {
  it('carries the profile into one library configuration', () => {
    const profile = profileOf({
      displayName: 'Gateway',
      headers: { 'x-tenant': 'acme' },
      includeUsage: true,
      extraBody: { top_k: 40 },
      models: [{ id: 'm', contextWindow: 8192, maxTokens: 1024 }],
    })
    const config = llmApiConfigOf(profile, 'sk-test')
    const provider = providerOf(config)
    expect(provider).toMatchObject({
      id: 'gateway',
      interfaceType: 'openai-chat-completions',
      displayName: 'Gateway',
      baseUrl: 'https://gateway.test/v1',
      apiKey: 'sk-test',
      // Caching is explicit only where the profile asked for it.
      caching: 'auto',
      includeUsage: true,
      extraBody: { top_k: 40 },
    })
    expect(provider.headers).toMatchObject({ 'x-tenant': 'acme' })
    // Attribution is part of every request the harness makes.
    expect(provider.headers?.['user-agent']).toMatch(/deepseek-harness\//u)
    expect(modelEntryOf(config, 'm')).toMatchObject({
      id: 'm',
      upstream: 'm',
      contextWindow: 8192,
      maxOutput: 1024,
    })
  })

  it('names a Gemini route the way the library does', () => {
    const profile = profileOf({
      // No endpoint of its own: the protocol's own default applies.
      baseURL: undefined,
      models: [{ id: 'gemini-4', capabilities: { effort: ['low', 'high'], thinking: ['enabled'], thinkingStyle: 'adaptive' } }],
    }, 'google-generative-ai')
    const config = llmApiConfigOf(profile, 'sk-test')
    expect(providerOf(config)).toMatchObject({
      id: 'gateway',
      // The profile vocabulary spells it the way the harness does; the library
      // reads its own name for the same wire.
      interfaceType: 'gemini-generate-content',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    })
    expect(modelEntryOf(config, 'gemini-4')).toMatchObject({
      capabilities: { effort: ['low', 'high'], thinking: ['enabled'], thinkingStyle: 'adaptive' },
    })
    // Nothing makes the library send a cap on a wire that does not demand one.
    expect(modelEntryOf(config, 'gemini-4').defaults).not.toHaveProperty('maxTokens')
  })

  it('carries a decision-model route into a library configuration it accepts', () => {
    const profile = profileOf({ baseURL: undefined, models: [{ id: 'decision-model' }] }, 'systemone')
    const config = llmApiConfigOf(profile, 'sk-test')
    expect(providerOf(config)).toMatchObject({
      id: 'gateway',
      interfaceType: 'systemone',
      baseUrl: 'https://api.typesafe.ai/v1',
      apiKey: 'sk-test',
    })
    expect(modelEntryOf(config, 'decision-model')).toMatchObject({
      contextWindow: 256_000,
      maxOutput: 65_536,
      capabilities: { modalities: ['text', 'image'] },
    })
    expect(createLLM(config).validate()).toEqual([])
  })

  it('states no thinking modes for a model that declared none', () => {
    // An empty list would claim the endpoint accepts no mode at all, which is
    // what turns an effort-bearing request into a refusal; a profile that said
    // nothing about modes is left unsaid.
    const profile = profileOf({
      models: [{ id: 'm', capabilities: { effort: ['low', 'high'], thinkingStyle: 'adaptive' } }],
    }, 'google-generative-ai')
    const capabilities = modelEntryOf(llmApiConfigOf(profile, 'sk-test'), 'm').capabilities
    expect(capabilities).not.toHaveProperty('thinking')
    expect(capabilities).toMatchObject({ effort: ['low', 'high'], thinkingStyle: 'adaptive' })
  })

  it('leaves admission and retries to the layers that can be interrupted', () => {
    const provider = providerOf(llmApiConfigOf(profileOf(), undefined))
    // The library's queue is not abortable, so this plugin's limiter keeps
    // admission and the library declares no queue of its own.
    expect(provider.maxConcurrent).toBeUndefined()
    // `dsh-llm-retry` repeats the whole stream; a second retry loop under it
    // would repeat a request the caller already decided to repeat.
    expect(provider.retry).toEqual({ maxAttempts: 1 })
    // The harness watchdog owns idle detection and reports TIMEOUT in its own
    // vocabulary, so the library's watchdog is off.
    expect(provider.streamIdleTimeoutMs).toBe(0)
  })

  it('states an integer connect budget from the route\'s idle timeout', () => {
    const provider = providerOf(llmApiConfigOf(profileOf({ streamIdleTimeoutMs: 45_000.5 }), undefined))
    // The library validates a positive integer, so a profile that states a
    // fractional idle timeout must not make the whole route invalid.
    expect(provider.connectTimeoutMs).toBe(45_001)
  })

  it('asks for explicit caching only on the wire that marks breakpoints', () => {
    const messages = providerOf(llmApiConfigOf(profileOf({ promptCaching: true }, 'anthropic-messages'), 'sk-ant'))
    expect(messages.caching).toBe('explicit')
  })

  it('spells the credential both ways a Messages endpoint may read it', () => {
    const provider = providerOf(llmApiConfigOf(profileOf({ models: [{ id: 'claude-x' }] }, 'anthropic-messages'), 'sk-ant'))
    expect(provider.headers).toMatchObject({ authorization: 'Bearer sk-ant' })
    // The library writes `x-api-key` itself from `apiKey`.
    expect(provider.headers?.['x-api-key']).toBeUndefined()
    expect(provider.apiKey).toBe('sk-ant')
  })

  it('binds every model to the one family a route declares', () => {
    const config = llmApiConfigOf(profileOf({ models: [{ id: 'm' }, { id: 'n' }] }), 'sk-test')
    expect(config.families).toEqual([{ id: LLM_API_FAMILY }])
    for (const model of config.models ?? []) expect(model.family).toBe(LLM_API_FAMILY)
    // The library resolves a family for every declared model, and a model that
    // reaches none is a `NO_MATCH` error that refuses every request on the
    // route. Reading the views back is what proves the binding lands: a route
    // whose family went missing would report `error` here, not on a live call.
    const views = createLLM(config).models()
    expect(views.map(view => view.id)).toEqual(['m', 'n'])
    for (const view of views) expect(view.state).toBe('ok')
  })
})

describe('required output caps', () => {
  it('asks the library to apply the profile\'s request defaults', () => {
    const config = llmApiConfigOf(profileOf({
      models: [{ id: 'm', defaults: { temperature: 0.3, topP: 0.9, topK: 40, maxTokens: 2048 } }],
    }), undefined)
    // The library sends only what a caller states unless the model opts in, and
    // a profile's `defaults` are exactly what this model sends when the caller
    // names none.
    expect(modelEntryOf(config, 'm').defaults).toMatchObject({
      apply: true,
      temperature: 0.3,
      topP: 0.9,
      topK: 40,
      maxTokens: 2048,
    })
  })

  it('sends none on the chat-completions wire unless the profile states one', () => {
    expect(modelEntryOf(llmApiConfigOf(profileOf({ models: [{ id: 'm', maxTokens: 4096 }] }), undefined), 'm')
      .defaults?.maxTokens).toBeUndefined()
  })

  it('falls back to the family cap on the Messages wire', () => {
    const profile = profileOf({ models: [{ id: 'claude-sonnet-4-5', maxTokens: 4096 }] }, 'anthropic-messages')
    const cap = modelEntryOf(llmApiConfigOf(profile, undefined), 'claude-sonnet-4-5').defaults?.maxTokens
    expect(cap).toBeGreaterThan(0)
    // The model's own capacity stays its capability, not its request default.
    expect(modelEntryOf(llmApiConfigOf(profile, undefined), 'claude-sonnet-4-5').maxOutput).toBe(4096)
  })

  it("falls back to the model's capacity on the Responses wire", () => {
    const profile = profileOf({ models: [{ id: 'm', maxTokens: 4096 }] }, 'openai-responses')
    expect(modelEntryOf(llmApiConfigOf(profile, undefined), 'm').defaults?.maxTokens).toBe(4096)
  })

  it('lets the profile state its own default before either fallback wins', () => {
    const responses = profileOf({ models: [{ id: 'm', maxTokens: 4096, defaults: { maxTokens: 512 } }] }, 'openai-responses')
    expect(modelEntryOf(llmApiConfigOf(responses, undefined), 'm').defaults?.maxTokens).toBe(512)
    const messages = profileOf(
      { models: [{ id: 'claude-sonnet-4-5', maxTokens: 4096, defaults: { maxTokens: 512 } }] },
      'anthropic-messages',
    )
    expect(modelEntryOf(llmApiConfigOf(messages, undefined), 'claude-sonnet-4-5').defaults?.maxTokens).toBe(512)
  })
})

describe('capability spelling', () => {
  it('declares what the profile states and nothing it withholds', () => {
    const config = llmApiConfigOf(profileOf({
      models: [{
        id: 'm',
        capabilities: { modalities: ['text', 'image'], tools: false, effort: ['low', 'high'], thinking: ['enabled'] },
      }],
    }), undefined)
    expect(modelEntryOf(config, 'm').capabilities).toMatchObject({
      modalities: ['text', 'image'],
      tools: false,
      effort: ['low', 'high'],
      thinking: ['enabled'],
    })
  })

  it('asks for deferred tools only where the route reads mid-history changes', () => {
    const reading = llmApiConfigOf(profileOf({
      models: [{
        id: 'claude-sonnet-4-5',
        capabilities: { systemPromptUpdate: 'in-history', toolUpdate: 'in-history' },
      }],
    }, 'anthropic-messages'), undefined)
    expect(modelEntryOf(reading, 'claude-sonnet-4-5').capabilities?.deferLoading).toBe(true)
    const restating = llmApiConfigOf(profileOf({ models: [{ id: 'm' }] }), undefined)
    expect(modelEntryOf(restating, 'm').capabilities?.deferLoading).toBeUndefined()
  })
})

describe('instance lifetime', () => {
  it('serves a model the profile left out by declaring it on demand', () => {
    const profile = profileOf({ models: [] })
    const llm = new LlmApiRuntime().instanceFor(profile, 'sk-test', modelOf(profile, 'undeclared'))
    // The harness advertised these facts to the model, so the library's own
    // capability checks and request defaults must act on the same ones.
    expect(llm.model('undeclared')).toMatchObject({
      id: 'undeclared',
      contextWindow: modelOf(profile, 'undeclared').contextWindow,
    })
  })

  it('reuses one instance per profile and credential', () => {
    const runtime = new LlmApiRuntime()
    const profile = profileOf()
    expect(runtime.instanceFor(profile, 'sk-a')).toBe(runtime.instanceFor(profile, 'sk-a'))
    // A rotated secret rebuilds: the credential is part of what an instance is.
    expect(runtime.instanceFor(profile, 'sk-b')).not.toBe(runtime.instanceFor(profile, 'sk-a'))
  })

  it('declares an on-demand model once, not on every call', () => {
    const runtime = new LlmApiRuntime()
    const profile = profileOf({ models: [] })
    const llm = runtime.instanceFor(profile, undefined, modelOf(profile, 'late'))
    const before = llm.models().length
    runtime.instanceFor(profile, undefined, modelOf(profile, 'late'))
    expect(llm.models()).toHaveLength(before)
  })

  it('caps the on-demand declarations one instance accumulates', () => {
    const runtime = new LlmApiRuntime()
    const profile = profileOf({ models: [] })
    for (let index = 0; index < 128; index += 1) {
      runtime.instanceFor(profile, undefined, modelOf(profile, `on-demand-${String(index)}`))
    }
    expect(() => runtime.instanceFor(profile, undefined, modelOf(profile, 'one-too-many')))
      .toThrowError(/on-demand models; list model "one-too-many" in the profile/u)
  })
})