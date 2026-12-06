/**
 * Durable history to library request: the repair a session log needs, the
 * system-prompt placement, tool changes, image projection, and reasoning
 * replay.
 */
import { describe, expect, it } from 'vitest'
import type { RequestImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { NormalizedChatRequest } from '@snnh/llm-api'
import { chatRequestOf, MISSING_RESULT_TEXT, toMessages, TRIMMED_TURN_TEXT } from '../src/request.ts'
import { replayEnvelope, REPLAY_KIND, REPLAY_VERSION } from '../src/replay.ts'
import { modelOf, resolveProfiles, type ResolvedOwcProviderProfile } from '../src/profiles.ts'
import {
  assistant,
  developerWith,
  image,
  request,
  requestImage,
  system,
  text,
  toolAddition,
  toolCall,
  toolRemoval,
  toolResult,
  toolResultWith,
  toolSchema,
  user,
} from './messages.ts'

/** One resolved route. */
const routeFor = (
  interfaceType: 'openai-chat-completions' | 'anthropic-messages' | 'openai-responses' = 'openai-chat-completions',
  overrides: Record<string, unknown> = {},
): ResolvedOwcProviderProfile => {
  const profile = resolveProfiles({
    gateway: { interfaceType, baseURL: 'https://gateway.test/v1', models: [{ id: 'm' }], ...overrides },
  }).get('gateway')
  if (profile === undefined) throw new Error('the route did not resolve')
  return profile
}

/** One request over a route and prepared images. */
const mapped = (
  profile: ResolvedOwcProviderProfile,
  overrides: Parameters<typeof request>[0] = {},
  versions: ReadonlyMap<string, RequestImageAttachment> = new Map(),
  id = 'm',
): NormalizedChatRequest => {
  const sent = chatRequestOf(
    request(overrides),
    profile,
    modelOf(profile, id),
    versions,
    new AbortController().signal,
  )
  // `ChatRequest.messages` is optional in the library's type because a raw-body
  // request may omit it; every request built here states one, and the specs
  // read it by index.
  return { ...sent, messages: sent.messages ?? [] }
}

describe('system prompt placement', () => {
  it('hoists the leading system turn into the request system slot', () => {
    const sent = mapped(routeFor(), { messages: [system('be brief'), user([text('hi')])] })
    expect(sent.system).toBe('be brief')
    expect(sent.messages).toEqual([{ role: 'user', content: 'hi' }])
  })

  it('keeps a mid-history developer turn where it stands', () => {
    const sent = mapped(routeFor(), {
      messages: [
        system('be brief'),
        user([text('hi')]),
        developerWith([text('use the short tool')]),
        assistant([text('ok')]),
      ],
    })
    expect(sent.system).toBe('be brief')
    expect(sent.messages).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'system', content: 'use the short tool' },
      { role: 'assistant', content: 'ok' },
    ])
  })

  it('carries mid-history tool changes as the library reference list', () => {
    const sent = mapped(routeFor('anthropic-messages'), {
      messages: [
        system('be brief'),
        user([text('hi')]),
        developerWith([toolAddition('shell'), toolRemoval('search')]),
      ],
    })
    expect(sent.messages).toContainEqual({
      role: 'system',
      toolChanges: { add: ['shell'], remove: ['search'] },
    })
  })

  it("uses a one-shot caller's system text when no turn states one", () => {
    const sent = mapped(routeFor(), { system: 'one shot', messages: [user([text('hi')])] })
    expect(sent.system).toBe('one shot')
  })
})

describe('tool pairing repair', () => {
  it('answers a call whose result never landed with the placeholder', () => {
    const sent = mapped(routeFor(), {
      messages: [user([text('go')]), assistant([toolCall('call_a', 'shell', '{"cmd":"ls"}')])],
    })
    expect(sent.messages).toEqual([
      { role: 'user', content: 'go' },
      {
        role: 'assistant',
        toolCalls: [{ id: 'call_a', name: 'shell', input: { cmd: 'ls' } }],
      },
      { role: 'tool', toolCallId: 'call_a', name: 'shell', content: MISSING_RESULT_TEXT },
    ])
  })

  it('keeps a landed result, its error flag, and its own content', () => {
    const sent = mapped(routeFor(), {
      messages: [
        assistant([toolCall('call_a', 'shell', '{}')]),
        toolResultWith('call_a', [text('boom')], { isError: true }),
      ],
    })
    expect(sent.messages).toContainEqual({
      role: 'tool',
      toolCallId: 'call_a',
      name: 'shell',
      content: 'boom',
      isError: true,
    })
  })

  it('drops an orphan result and a repeated call id', () => {
    const sent = mapped(routeFor(), {
      messages: [
        assistant([toolCall('call_a', 'shell', '{}'), toolCall('call_a', 'shell', '{}')]),
        toolResult('call_a', 'first'),
        toolResult('call_a', 'second'),
        toolResult('call_z', 'stray'),
      ],
    })
    expect(sent.messages).toEqual([
      { role: 'assistant', toolCalls: [{ id: 'call_a', name: 'shell', input: {} }] },
      { role: 'tool', toolCallId: 'call_a', name: 'shell', content: 'first' },
    ])
  })

  it('gives a call whose arguments never streamed an empty object', () => {
    const sent = mapped(routeFor(), { messages: [assistant([toolCall('call_a', 'shell', '')])] })
    expect(sent.messages[0]).toMatchObject({ toolCalls: [{ id: 'call_a', name: 'shell', input: {} }] })
  })
})

describe('image projection', () => {
  it('carries a prepared version beside its media type', () => {
    const versions = new Map([['sha256:a', requestImage('abc', 'image/webp')]])
    const sent = mapped(routeFor(), { messages: [user([text('look'), image('sha256:a')])] }, versions)
    expect(sent.messages[0]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'look' },
        { type: 'image', data: 'YWJj', mediaType: 'image/webp' },
      ],
    })
  })

  it('states an offloaded occurrence as its placeholder text', () => {
    const sent = mapped(routeFor(), { messages: [user([image('sha256:a', {}, true)])] })
    expect(JSON.stringify(sent.messages)).toContain('sha256:a')
    expect(sent.messages[0]).toMatchObject({ role: 'user' })
    expect(typeof sent.messages[0]?.content).toBe('string')
  })

  it('refuses a retained occurrence with no prepared version', () => {
    expect(() => mapped(routeFor(), { messages: [user([image('sha256:a')])] }))
      .toThrowError(/without a prepared version/u)
  })
})

describe('reasoning replay', () => {
  const reasoning = { type: 'reasoning' as const, text: 'step one' }

  it('replays the text for a route that declared replay', () => {
    const profile = routeFor('openai-chat-completions', {
      models: [{ id: 'm', capabilities: { reasoningContent: true, replayReasoning: true } }],
    })
    const sent = mapped(profile, {
      messages: [user([text('hi')]), assistant([reasoning, text('done')])],
    })
    expect(sent.messages[1]).toMatchObject({ reasoning: { text: 'step one' } })
  })

  it('sends no reasoning for a turn another provider produced', () => {
    const profile = routeFor('openai-chat-completions', {
      models: [{ id: 'm', capabilities: { reasoningContent: true, replayReasoning: true } }],
    })
    const sent = mapped(profile, {
      messages: [
        user([text('hi')]),
        assistant([reasoning, text('done')], { provider: 'elsewhere' }),
      ],
    })
    expect(sent.messages[1]).not.toHaveProperty('reasoning')
  })

  it('replays the signature an Anthropic route recorded', () => {
    const profile = routeFor('anthropic-messages')
    const source = {
      replayState: replayEnvelope([
        null,
        { thinking: { text: 'step one', signature: 'sig-1', blocks: [{ type: 'thinking' as const, text: 'step one', signature: 'sig-1' }] } },
      ]),
    }
    const sent = mapped(profile, {
      messages: [user([text('hi')]), assistant([text('done'), reasoning], source)],
    })
    expect(sent.messages[1]).toMatchObject({
      reasoning: { text: 'step one', signature: 'sig-1', blocks: [{ type: 'thinking', signature: 'sig-1' }] },
    })
  })

  it('sends no Anthropic reasoning whose signature is gone', () => {
    const profile = routeFor('anthropic-messages')
    const sent = mapped(profile, {
      messages: [user([text('hi')]), assistant([reasoning, text('done')])],
    })
    expect(sent.messages[1]).not.toHaveProperty('reasoning')
  })

  it('reads an envelope written by another adapter as nothing to replay', () => {
    const profile = routeFor('openai-chat-completions', {
      models: [{ id: 'm', capabilities: { reasoningContent: true, replayReasoning: true } }],
    })
    const sent = mapped(profile, {
      messages: [
        user([text('hi')]),
        assistant([reasoning, text('done')], {
          replayState: { response: { kind: 'someone-else', version: 1 }, blocks: [{ thinking: { text: 'x' } }] },
        }),
      ],
    })
    // The text survives as the route's own fallback; the foreign envelope is ignored.
    expect(sent.messages[1]).toMatchObject({ reasoning: { text: 'step one' } })
  })

  it('replays the exact shape this adapter writes', () => {
    const profile = routeFor('anthropic-messages')
    const envelope = replayEnvelope([null, { thinking: { text: 't', redacted: 'r' } }])
    expect(envelope.response).toEqual({ kind: REPLAY_KIND, version: REPLAY_VERSION })
    const sent = mapped(profile, {
      messages: [user([text('hi')]), assistant([text('done'), reasoning], { replayState: envelope })],
    })
    expect(sent.messages[1]).toMatchObject({
      reasoning: { text: 'step one', redacted: 'r', blocks: [{ type: 'redacted_thinking', data: 'r' }] },
    })
  })
})

describe('request fields', () => {
  it('maps tools, deferred declarations, and the reasoning level', () => {
    const profile = routeFor('anthropic-messages', {
      models: [{
        id: 'm',
        capabilities: { effort: ['low', 'high'], thinking: ['enabled', 'disabled'], thinkingStyle: 'thinking', toolUpdate: 'addition-only' },
      }],
    })
    const sent = mapped(profile, {
      tools: [{ ...toolSchema(), deferLoading: true }],
      reasoningEffort: 'high' as never,
      maxTokens: 256,
      temperature: 0.2,
      stop: ['END'],
    })
    expect(sent.tools).toEqual([{
      name: 'shell',
      description: 'run shell',
      parameters: { type: 'object', properties: {} },
      deferLoading: true,
    }])
    expect(sent.deferredTools).toEqual(['shell'])
    expect(sent).toMatchObject({
      effort: 'high',
      thinking: 'enabled',
      maxTokens: 256,
      temperature: 0.2,
      stop: ['END'],
      provider: 'gateway',
      model: 'm',
    })
  })

  it('omits tools for a model that declared none', () => {
    const profile = routeFor('openai-chat-completions', {
      models: [{ id: 'm', capabilities: { tools: false } }],
    })
    expect(mapped(profile, { tools: [toolSchema()] })).not.toHaveProperty('tools')
  })

  it("spells the Messages wire's sampling parameters in its own vocabulary", () => {
    const profile = routeFor('anthropic-messages', {
      models: [{ id: 'm', defaults: { temperature: 0.3, topP: 0.9, topK: 5 } }],
    })
    // The library's Messages adapter carries none of these fields, so a route
    // that declares them asks for them through the extra-body channel.
    expect(mapped(profile, { temperature: 0.7, stop: ['END'] }).extra).toEqual({
      temperature: 0.7,
      top_p: 0.9,
      top_k: 5,
      stop_sequences: ['END'],
    })
    // A caller's value wins over the declared default; the rest still travels.
    expect(mapped(profile).extra).toEqual({ temperature: 0.3, top_p: 0.9, top_k: 5 })
  })

  it('keeps a Messages turn that carries nothing, so the roles still alternate', () => {
    // A turn whose reasoning could not be replayed and whose calls an earlier
    // turn already declared: the protocol refuses an empty turn and does not
    // merge roles, so the omission is stated instead of the turn dropped.
    const profile = routeFor('anthropic-messages')
    const empty = assistant([])
    const messages = toMessages(
      request({ messages: [user([text('one')]), empty, user([text('two')])] }),
      profile,
      modelOf(profile, 'm'),
      new Map(),
    ).messages
    expect(messages).toEqual([
      { role: 'user', content: 'one' },
      { role: 'assistant', content: TRIMMED_TURN_TEXT },
      { role: 'user', content: 'two' },
    ])
    // The OpenAI wires take an empty turn or drop it without consequence.
    const chat = routeFor('openai-chat-completions')
    expect(toMessages(
      request({ messages: [user([text('one')]), empty, user([text('two')])] }),
      chat,
      modelOf(chat, 'm'),
      new Map(),
    ).messages).toEqual([{ role: 'user', content: 'one' }, { role: 'user', content: 'two' }])
  })

  it('leaves the two OpenAI wires to the library', () => {
    const profile = routeFor('openai-chat-completions', {
      models: [{ id: 'm', defaults: { temperature: 0.3 } }],
    })
    expect(mapped(profile, { temperature: 0.7 })).not.toHaveProperty('extra')
  })

  it('sends no fields the caller left open', () => {
    const sent = mapped(routeFor())
    for (const key of ['maxTokens', 'temperature', 'stop', 'tools', 'effort', 'thinking', 'system']) {
      expect(sent, key).not.toHaveProperty(key)
    }
  })
})

describe('toMessages', () => {
  it('reports the leading system prompt beside the translated turns', () => {
    const profile = routeFor()
    const { system: prompt, messages } = toMessages(
      request({ messages: [system('be brief'), user([text('hi')])] }),
      profile,
      modelOf(profile, 'm'),
      new Map(),
    )
    expect(prompt).toBe('be brief')
    expect(messages).toEqual([{ role: 'user', content: 'hi' }])
  })
})
