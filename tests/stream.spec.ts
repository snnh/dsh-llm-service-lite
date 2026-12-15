/**
 * Library events to harness chunks: block identity and order, token
 * accounting per wire, the terminal finish, and every failure shape.
 */
import { describe, expect, it } from 'vitest'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import type { LLMEvent } from '@snnh/llm-api'
import { REPLAY_KIND, REPLAY_VERSION } from '../src/replay.ts'
import { tokenUsageOf, translateStream } from '../src/stream.ts'

/** One event stream over a fixed list. */
async function* events(list: readonly LLMEvent[]): AsyncGenerator<LLMEvent> {
  for (const event of list) yield event
}

/** Collect one translation. */
async function collect(
  list: readonly LLMEvent[],
  interfaceType: 'openai-chat-completions' | 'anthropic-messages' | 'openai-responses' = 'openai-chat-completions',
): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of translateStream(events(list), { provider: 'gateway', interfaceType })) chunks.push(chunk)
  return chunks
}

/** Collect one translation that is expected to fail. */
async function failure(list: readonly LLMEvent[]): Promise<unknown> {
  return collect(list).catch((error: unknown) => error)
}

/** The text of every chunk of one type, in order. */
function texts(chunks: readonly StreamChunk[], type: 'text-delta' | 'reasoning-delta'): string[] {
  return chunks.flatMap(chunk => chunk.type === type ? [chunk.text] : [])
}

describe('block lifecycle', () => {
  it('opens, feeds, and closes one text block', async () => {
    const chunks = await collect([
      { type: 'text_delta', text: 'he' },
      { type: 'text_delta', text: 'llo' },
      { type: 'text_end', text: 'hello' },
      { type: 'usage', inputTokens: 3, outputTokens: 2, cacheRead: 0, cacheWrite: 0 },
      { type: 'done', stopReason: 'end_turn' },
    ])
    expect(chunks).toEqual([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'he' },
      { type: 'text-delta', index: 0, text: 'llo' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'hello' } },
      { type: 'usage', usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 } },
      {
        type: 'finish',
        reason: { kind: 'stop' },
        replayState: { response: { kind: REPLAY_KIND, version: REPLAY_VERSION }, blocks: [null] },
      },
    ])
  })

  it('gives reasoning its own block and records its provider value for replay', async () => {
    const chunks = await collect([
      { type: 'thinking_delta', text: 'think' },
      { type: 'thinking_end', text: 'think', signature: 'sig', block: { type: 'thinking', text: 'think', signature: 'sig' } },
      { type: 'text_delta', text: 'answer' },
      { type: 'text_end', text: 'answer' },
      { type: 'done', stopReason: 'end_turn' },
    ])
    expect(texts(chunks, 'reasoning-delta')).toEqual(['think'])
    expect(chunks).toContainEqual({
      type: 'block-end',
      index: 0,
      block: { type: 'reasoning', text: 'think' },
    })
    expect(chunks).toContainEqual({ type: 'block-end', index: 1, block: { type: 'text', text: 'answer' } })
    const finish = chunks.at(-1)
    expect(finish).toMatchObject({
      type: 'finish',
      replayState: {
        blocks: [
          {
            kind: 'reasoning',
            thinking: { text: 'think', signature: 'sig', blocks: [{ type: 'thinking', text: 'think', signature: 'sig' }] },
          },
          null,
        ],
      },
    })
  })

  it('keeps the signature Gemini put on an answer', async () => {
    const chunks = await collect([
      { type: 'text_delta', text: 'signed' },
      { type: 'text_end', text: 'signed', signature: 'sig-text' },
      { type: 'done', stopReason: 'end_turn' },
    ])
    expect(chunks.at(-1)).toMatchObject({
      type: 'finish',
      replayState: { blocks: [{ kind: 'text', signature: 'sig-text' }] },
    })
  })

  it('keeps the signature and call id Gemini bound to a tool call', async () => {
    const chunks = await collect([
      { type: 'tool_call', id: 'gem-1', name: 'shell', input: { cmd: 'ls' }, signature: 'sig-call', providerId: 'gem-1' },
      { type: 'done', stopReason: 'tool_use' },
    ])
    expect(chunks.at(-1)).toMatchObject({
      type: 'finish',
      replayState: { blocks: [{ kind: 'tool-call', signature: 'sig-call', providerId: 'gem-1' }] },
    })
  })

  it('records nothing for a call the endpoint did not sign', async () => {
    const chunks = await collect([
      { type: 'tool_call', id: 'call_a', name: 'shell', input: { cmd: 'ls' } },
      { type: 'done', stopReason: 'tool_use' },
    ])
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', replayState: { blocks: [null] } })
  })

  it('assembles a tool call from deltas and closes it on the whole-value event', async () => {
    const chunks = await collect([
      { type: 'tool_call_delta', id: 'call_a', name: 'shell', argumentsDelta: '{"cmd":' },
      { type: 'tool_call_delta', id: 'call_a', argumentsDelta: '"ls"}' },
      { type: 'tool_call', id: 'call_a', name: 'shell', input: { cmd: 'ls' } },
      { type: 'done', stopReason: 'tool_use' },
    ])
    expect(chunks).toEqual([
      { type: 'block-start', index: 0, blockType: 'tool-call' },
      { type: 'tool-call-delta', index: 0, id: 'call_a', name: 'shell', argumentsDelta: '{"cmd":' },
      { type: 'tool-call-delta', index: 0, id: 'call_a', name: 'shell', argumentsDelta: '"ls"}' },
      {
        type: 'block-end',
        index: 0,
        block: { type: 'tool-call', id: 'call_a', name: 'shell', arguments: '{"cmd":"ls"}' },
      },
      {
        type: 'finish',
        reason: { kind: 'tool-calls' },
        replayState: { response: { kind: REPLAY_KIND, version: REPLAY_VERSION }, blocks: [null] },
      },
    ])
  })

  it('opens a call the library reports only as a whole value', async () => {
    const chunks = await collect([
      { type: 'tool_call', id: 'call_a', name: 'shell', input: {} },
      { type: 'done', stopReason: 'tool_use' },
    ])
    expect(chunks[0]).toEqual({ type: 'block-start', index: 0, blockType: 'tool-call' })
    expect(chunks[1]).toMatchObject({ type: 'block-end', block: { type: 'tool-call', id: 'call_a', arguments: '{}' } })
  })

  it("closes a call the library left open under the provider's own id", async () => {
    const chunks = await collect([
      { type: 'tool_call_delta', id: 'call_a', name: 'shell', argumentsDelta: '{"cmd":"ls"}' },
      { type: 'done', stopReason: 'tool_use' },
    ])
    // The provider's id is the one the next request replays, so a call closed
    // by this adapter keeps it rather than inventing a name of its own.
    expect(chunks.at(-2)).toEqual({
      type: 'block-end',
      index: 0,
      block: { type: 'tool-call', id: 'call_a', name: 'shell', arguments: '{"cmd":"ls"}' },
    })
  })

  it('leaves an unreported usage to the harness estimator', async () => {
    const chunks = await collect([
      { type: 'text_delta', text: 'hi' },
      { type: 'text_end', text: 'hi' },
      { type: 'usage', inputTokens: 0, outputTokens: 0, cacheRead: 0, cacheWrite: 0 },
      { type: 'done', stopReason: 'end_turn' },
    ])
    expect(chunks.some(chunk => chunk.type === 'usage')).toBe(false)
  })

  it('closes a block the library never closed, keeping its content', async () => {
    const chunks = await collect([
      { type: 'text_delta', text: 'partial' },
      { type: 'done', stopReason: 'max_tokens' },
    ])
    expect(chunks).toContainEqual({ type: 'block-end', index: 0, block: { type: 'text', text: 'partial' } })
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'max-tokens' } })
  })

  it('turns a refusal into a complete stop', async () => {
    const chunks = await collect([
      { type: 'text_delta', text: 'I cannot help with that.' },
      { type: 'text_end', text: 'I cannot help with that.' },
      { type: 'done', stopReason: 'refusal' },
    ])
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
  })
})

describe('token accounting', () => {
  it('splits cache hits out of a prompt total that includes them', () => {
    expect(tokenUsageOf({ inputTokens: 10, outputTokens: 4, cacheRead: 3, cacheWrite: 0 }, true))
      .toEqual({ inputTokens: 7, outputTokens: 4, totalTokens: 14, cacheReadTokens: 3 })
  })

  it('keeps a wire that reports cache hits separately untouched', () => {
    // The Messages wire reports an uncached prompt beside its cache counters, so
    // the full-call total is their sum rather than the prompt alone.
    expect(tokenUsageOf({ inputTokens: 7, outputTokens: 4, cacheRead: 3, cacheWrite: 2 }, false))
      .toEqual({ inputTokens: 7, outputTokens: 4, totalTokens: 16, cacheReadTokens: 3, cacheWriteTokens: 2 })
  })

  it('still reports a usage report that only charges cache writes', async () => {
    const chunks = await collect([
      { type: 'text_delta', text: 'hi' },
      { type: 'text_end', text: 'hi' },
      { type: 'usage', inputTokens: 0, outputTokens: 0, cacheRead: 0, cacheWrite: 10 },
      { type: 'done', stopReason: 'end_turn' },
    ])
    expect(chunks).toContainEqual({
      type: 'usage',
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 10, cacheWriteTokens: 10 },
    })
  })

  it('refuses a counter that is not a non-negative safe integer', () => {
    expect(() => tokenUsageOf({ inputTokens: -1, outputTokens: 0, cacheRead: 0, cacheWrite: 0 }, true))
      .toThrowError(/invalid token usage/u)
    expect(() => tokenUsageOf({ inputTokens: 1, outputTokens: 1.5, cacheRead: 0, cacheWrite: 0 }, true))
      .toThrowError(/invalid token usage/u)
    expect(() => tokenUsageOf({ inputTokens: 1, outputTokens: 1, cacheRead: 5, cacheWrite: 0 }, true))
      .toThrowError(/invalid cached token usage/u)
  })
})

describe('failures', () => {
  it('reports a cut-off stream as a transport failure', async () => {
    await expect(failure([
      { type: 'text_delta', text: 'partial' },
      { type: 'done', stopReason: 'error' },
    ])).resolves.toMatchObject({ code: 'TRANSPORT' })
  })

  it('closes every block it opened before it reports a cut-off stream', async () => {
    const chunks: StreamChunk[] = []
    let failure: unknown
    try {
      for await (const chunk of translateStream(events([
        { type: 'text_delta', text: 'partial' },
        { type: 'done', stopReason: 'error' },
      ]), { provider: 'gateway', interfaceType: 'openai-chat-completions' })) chunks.push(chunk)
    } catch (error) {
      failure = error
    }
    expect(failure).toMatchObject({ code: 'TRANSPORT' })
    expect(chunks).toEqual([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'partial' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'partial' } },
    ])
  })

  it('reports a stream that ends without a terminal event', async () => {
    await expect(failure([{ type: 'text_delta', text: 'partial' }]))
      .resolves.toMatchObject({ code: 'TRANSPORT' })
  })

  it('reports a clean stream with no content as an empty response', async () => {
    await expect(failure([{ type: 'done', stopReason: 'end_turn' }]))
      .resolves.toMatchObject({ code: 'EMPTY_RESPONSE' })
  })

  it('translates an in-band failure and keeps its status', async () => {
    // The library raises its own error class; the translation classifies by
    // status, so a rate limit becomes the retryable harness code.
    const { LLMError } = await import('@snnh/llm-api')
    const raised = new LLMError('QUOTA', 'slow down', { status: 429, provider: 'gateway' })
    await expect(failure([{ type: 'error', error: raised }])).resolves.toMatchObject({
      code: 'RATE_LIMIT',
      failure: { status: 429 },
    })
  })

  it('ignores server-side tool activity the harness has no block for', async () => {
    const chunks = await collect([
      { type: 'server_tool', tool: 'web_search', phase: 'start' },
      { type: 'web_search_call', item: { id: 'ws_1' } },
      { type: 'text_delta', text: 'found' },
      { type: 'text_end', text: 'found' },
      { type: 'done', stopReason: 'end_turn' },
    ])
    expect(chunks).toEqual([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'found' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'found' } },
      {
        type: 'finish',
        reason: { kind: 'stop' },
        replayState: { response: { kind: REPLAY_KIND, version: REPLAY_VERSION }, blocks: [null] },
      },
    ])
  })
})
