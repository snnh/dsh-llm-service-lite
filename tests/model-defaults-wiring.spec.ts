/**
 * The family table, read through the resolution chain and the wires.
 *
 * `model-defaults.spec.ts` proves the table's own contents; this file proves
 * what the adapter does with them: filling a bare profile, letting a profile
 * overrule a family, refusing a declaration a family contradicts, and writing
 * the family's default effort where the caller named none.
 */
import { describe, expect, it } from 'vitest'
import { chatRequestOf } from '../src/request.ts'
import { LlmApiRuntime } from '../src/runtime.ts'
import type { ModelView } from '@snnh/llm-api'
import { modelOf, resolveProfiles, type ResolvedOwcProviderProfile } from '../src/profiles.ts'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'

/** One chat-completions route whose models the caller declares. */
const chatRoute = (models: Array<{ id: string } & Record<string, unknown>>): ResolvedOwcProviderProfile => {
  const profile = resolveProfiles({
    gateway: { interfaceType: 'openai-chat-completions', baseURL: 'https://gateway.test/v1', models },
  }).get('gateway')
  if (profile === undefined) throw new Error('the route did not resolve')
  return profile
}

/** One anthropic-messages route whose models the caller declares. */
const anthropicRoute = (models: Array<{ id: string } & Record<string, unknown>>): ResolvedOwcProviderProfile => {
  const profile = resolveProfiles({
    gateway: { interfaceType: 'anthropic-messages', baseURL: 'https://gateway.test/v1', models },
  }).get('gateway')
  if (profile === undefined) throw new Error('the route did not resolve')
  return profile
}

describe('family defaults in resolution', () => {
  it('fills a bare profile with what the model family documents', () => {
    const model = modelOf(chatRoute([{ id: 'deepseek-v4-flash' }]), 'deepseek-v4-flash')
    expect(model).toMatchObject({
      family: 'deepseek-v4-vision',
      modalities: ['text', 'image'],
      reasoningContent: true,
      replayReasoning: true,
      replayRequired: true,
      thinkingStyle: 'thinking',
      effort: ['low', 'high', 'max'],
      effortDefault: 'high',
    })
  })

  it('lets a profile overrule the family, field by field', () => {
    const model = modelOf(chatRoute([{
      id: 'deepseek-v4-flash',
      capabilities: { modalities: ['text'], effort: ['high'], reasoningContent: false },
    }]), 'deepseek-v4-flash')
    // The declared modality list and ladder win, and a declared ladder means
    // the family's default level no longer applies to it.
    expect(model).toMatchObject({ modalities: ['text'], effort: ['high'], reasoningContent: false })
    expect(model.effortDefault).toBeUndefined()
    // A family's mandatory replay is not overruled by a declaration that only
    // says the endpoint returns no reasoning content.
    expect(model.replayReasoning).toBe(true)
  })

  it('refuses turning off a replay the family requires', () => {
    expect(() => chatRoute([{ id: 'deepseek-v4-flash', capabilities: { replayReasoning: false } }]))
      .toThrow(/family "deepseek-v4-vision" requires it/)
    expect(() => chatRoute([{ id: 'qwen3.8-max', capabilities: { replayReasoning: false } }]))
      .toThrow(/requires it/)
  })

  it('honours turning off a replay the family only declares', () => {
    const model = modelOf(chatRoute([{ id: 'qwen3.8-flash', capabilities: { replayReasoning: false } }]), 'qwen3.8-flash')
    // A replay needs both halves: the endpoint returns reasoning content and the
    // route sends it back, and turning either off is enough to stop it.
    expect(model.replayReasoning).toBe(false)
    expect(model.reasoningContent).toBe(true)
    // The family's own answer stays on when nothing overrides it.
    expect(modelOf(chatRoute([{ id: 'qwen3.8-flash' }]), 'qwen3.8-flash')).toMatchObject({
      replayReasoning: true,
      reasoningContent: true,
    })
  })

  it('gives an id the route never enumerated its family facts too', () => {
    const profile = chatRoute([])
    expect(modelOf(profile, 'glm-5.3-flash')).toMatchObject({
      family: 'glm-5.3-vision',
      modalities: ['text', 'image'],
      effortDefault: 'max',
    })
    expect(modelOf(profile, 'acme-7b')).toMatchObject({ family: undefined, modalities: ['text'], effort: [] })
  })
})

/** The library request one call would send for a route. */
const requestOf = (
  profile: ResolvedOwcProviderProfile,
  options: Partial<GenerateOptions> = {},
  id = 'm',
): ReturnType<typeof chatRequestOf> => chatRequestOf(
  { model: id, provider: 'gateway', messages: [], ...options },
  profile,
  modelOf(profile, id),
  new Map(),
  new AbortController().signal,
)

/** How the library resolves one model of a route — declared or resolved on demand. */
const viewOf = (profile: ResolvedOwcProviderProfile, id: string): ModelView => {
  const runtime = new LlmApiRuntime()
  const llm = runtime.instanceFor(profile, undefined, modelOf(profile, id))
  const view = llm.model(id, profile.provider)
  if (view === undefined) throw new Error(`the route did not resolve ${id}`)
  return view
}

describe('family defaults on the request path', () => {
  it('writes the family default effort where the caller named none', () => {
    const profile = chatRoute([{ id: 'deepseek-v4-flash' }])
    expect(requestOf(profile, {}, 'deepseek-v4-flash')).toMatchObject({
      effort: 'high',
      thinking: 'enabled',
    })
    // A caller's own level still wins over the family default.
    expect(requestOf(profile, { reasoningEffort: 'max' as never }, 'deepseek-v4-flash'))
      .toMatchObject({ effort: 'max' })
  })

  it('sends no effort for a model whose family declares neither a ladder nor a default', () => {
    const profile = chatRoute([{ id: 'acme-7b', capabilities: { effort: ['low', 'high'] } }])
    expect(requestOf(profile, {}, 'acme-7b')).not.toHaveProperty('effort')
    expect(requestOf(profile, { reasoningEffort: 'high' as never }, 'acme-7b'))
      .toMatchObject({ effort: 'high' })
  })

  it('does not put a max_tokens on a chat request the caller left open', () => {
    const profile = chatRoute([{ id: 'deepseek-v4-flash', maxTokens: 4096 }])
    // The cap stays the model's capability; only a declared request default is
    // written when a caller states none, so the chat wire sends no cap here.
    expect(viewOf(profile, 'deepseek-v4-flash').defaults).not.toHaveProperty('maxTokens')
    expect(requestOf(profile, {}, 'deepseek-v4-flash')).not.toHaveProperty('maxTokens')
  })

  it('sends the family cap on the Anthropic wire, and the caller wins over it', () => {
    const profile = anthropicRoute([])
    expect(viewOf(profile, 'claude-opus-5-5').defaults).toMatchObject({ maxTokens: 128 * 1024 })
    expect(viewOf(profile, 'acme-7b').defaults).toMatchObject({ maxTokens: 64 * 1024 })
    // A caller's own cap travels as the request's own field and wins.
    expect(requestOf(profile, { maxTokens: 1024 }, 'claude-opus-5-5')).toMatchObject({ maxTokens: 1024 })
    expect(requestOf(profile, {}, 'claude-opus-5-5')).not.toHaveProperty('maxTokens')
  })

  it('declares the family reasoning facts to the library', () => {
    const profile = chatRoute([{ id: 'deepseek-v4-flash' }])
    expect(viewOf(profile, 'deepseek-v4-flash').capabilities).toMatchObject({
      modalities: ['text', 'image'],
      reasoningContent: true,
      effort: ['low', 'high', 'max'],
      thinkingStyle: 'thinking',
    })
  })
})
