/**
 * The adapter, end to end, against a mock HTTP provider.
 *
 * The wires themselves belong to `@snnh/llm-api` and are covered by that
 * library's own tests; what this file proves is everything between the harness
 * seam and the library: the route facts an operator sees, the chunk sequence a
 * stream produces, the request the durable history becomes, image projection
 * through the attachment provider, admission, timeouts, and failure codes.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import type { ImageBlock, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { AttachmentStore, ImageAttachmentRef, ImageRequestTarget } from '@deepseek-ai/dsh-attachment'
import { OwcProfilesAdapter } from '../src/adapter.ts'
import { ConcurrencyLimiter } from '../src/limiter.ts'
import { resolveProfiles, type ResolvedOwcProviderProfile } from '../src/profiles.ts'
import { LlmApiRuntime } from '../src/runtime.ts'
import { REPLAY_KIND, REPLAY_VERSION } from '../src/replay.ts'
import { assistant, image, request, requestImage, system, text, toolCall, toolResult, toolResultWith, user } from './messages.ts'

/** A request with one user turn: the library refuses an empty message list. */
const oneShot = (): ReturnType<typeof request> => request({ messages: [user([text('hi')])] })

/** One running mock provider. */
interface Provider {
  url: string
  close: () => Promise<void>
  /** Bodies the provider received, in arrival order. */
  readonly bodies: Record<string, unknown>[]
  /** Request paths the provider received, in arrival order. */
  readonly paths: string[]
  /** Headers the provider received, in arrival order. */
  readonly headers: IncomingMessage['headers'][]
}

/** Start a chat-completions mock that answers every request with the handler's frames. */
async function provider(
  handler: (response: ServerResponse, body: Record<string, unknown>) => void,
): Promise<Provider> {
  const bodies: Record<string, unknown>[] = []
  const paths: string[] = []
  const headers: IncomingMessage['headers'][] = []
  const server: Server = createServer((incoming: IncomingMessage, outgoing: ServerResponse) => {
    const chunks: Buffer[] = []
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
    incoming.on('end', () => {
      paths.push(incoming.url ?? '')
      headers.push(incoming.headers)
      bodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>)
      handler(outgoing, bodies[bodies.length - 1] ?? {})
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the mock provider did not bind a port')
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    bodies,
    paths,
    headers,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => { if (error === undefined) resolve(); else reject(error) })
    }),
  }
}

/** Write one SSE frame. */
function frame(response: ServerResponse, payload: unknown): void {
  response.write(`data: ${typeof payload === 'string' ? payload : JSON.stringify(payload)}\n\n`)
}

/** Answer with a complete text turn. */
function textTurn(response: ServerResponse, content = 'hello'): void {
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  frame(response, { choices: [{ finish_reason: null, delta: { content } }] })
  frame(response, { choices: [{ finish_reason: 'stop', delta: {} }], usage: { prompt_tokens: 3, completion_tokens: 1 } })
  frame(response, '[DONE]')
  response.end()
}

/** Answer a model call with one complete Messages text turn. */
function messagesTurn(response: ServerResponse, content = 'hello'): void {
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  frame(response, { type: 'message_start', message: { id: 'msg_1', usage: { input_tokens: 3, output_tokens: 1 } } })
  frame(response, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  frame(response, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: content } })
  frame(response, { type: 'content_block_stop', index: 0 })
  frame(response, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } })
  frame(response, { type: 'message_stop' })
  response.end()
}

/** Answer a model call with one complete Responses turn. */
function responsesTurn(response: ServerResponse, content = 'hello'): void {
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  frame(response, { type: 'response.created', response: { id: 'resp_1' } })
  frame(response, { type: 'response.output_item.added', item: { type: 'message', id: 'msg_1' }, output_index: 0 })
  frame(response, { type: 'response.output_text.delta', delta: content, output_index: 0 })
  frame(response, { type: 'response.output_text.done', text: content, output_index: 0 })
  frame(response, {
    type: 'response.completed',
    response: {
      id: 'resp_1',
      status: 'completed',
      output: [],
      usage: { input_tokens: 3, output_tokens: 2, input_tokens_details: { cached_tokens: 1 } },
    },
  })
  response.end()
}

/** One resolved route pointing at the mock provider. */
const routeFor = (url: string, overrides: Record<string, unknown> = {}): ResolvedOwcProviderProfile => {
  const profile = resolveProfiles({
    gateway: { interfaceType: 'openai-chat-completions', baseURL: url, models: [{ id: 'm' }], ...overrides },
  }).get('gateway')
  if (profile === undefined) throw new Error('the route did not resolve')
  return profile
}

/** An adapter over one fixed route, with credential resolution the caller controls. */
const adapterFor = (
  profile: ResolvedOwcProviderProfile | (() => ResolvedOwcProviderProfile),
  resolveApiKey: () => Promise<string | undefined> = () => Promise.resolve('sk-test'),
  resolveAttachments?: () => AttachmentStore | undefined,
): OwcProfilesAdapter => {
  const profiles = (): ReadonlyMap<string, ResolvedOwcProviderProfile> => {
    const current = typeof profile === 'function' ? profile() : profile
    return new Map([[current.provider, current]])
  }
  return new OwcProfilesAdapter({
    profiles,
    limiter: () => new ConcurrencyLimiter(3),
    resolveApiKey: () => resolveApiKey(),
    ...resolveAttachments === undefined ? {} : { resolveAttachments },
    runtime: new LlmApiRuntime(),
  })
}

/** An attachment provider answering with one PNG request version over the given bytes. */
const attachmentStore = (bytes = 4): AttachmentStore => ({
  readImageRequest: (ref: ImageAttachmentRef, target: ImageRequestTarget) => Promise.resolve({
    ...requestImage(Buffer.alloc(bytes).toString('latin1')),
    attachment: ref,
    bytes,
    width: target.width,
    height: target.height,
  }),
} as never)

/** Collect one stream. */
async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

/** The replay metadata every terminal chunk carries. */
const replayOf = (blocks: readonly unknown[]): unknown => ({
  response: { kind: REPLAY_KIND, version: REPLAY_VERSION },
  blocks,
})

const running: Provider[] = []
afterEach(async () => {
  await Promise.all(running.splice(0).map(entry => entry.close()))
})

describe('owc profiles adapter', () => {
  it('carries a declared image to the endpoint as an inline part', async () => {
    const upstream = await provider((response) => { textTurn(response) })
    running.push(upstream)
    const adapter = adapterFor(
      routeFor(upstream.url, { models: [{ id: 'm', capabilities: { modalities: ['text', 'image'] } }] }),
      () => Promise.resolve('sk-test'),
      () => attachmentStore(),
    )
    await collect(adapter.stream(request({ messages: [user([text('what is this?'), image('sha256:a')], 'u1')] })))
    expect(upstream.bodies[0]?.messages).toEqual([{
      role: 'user',
      content: [
        { type: 'text', text: 'what is this?' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${Buffer.alloc(4).toString('base64')}` } },
      ],
    }])
  })

  it('carries a tool-result image inside the chat-completions tool message', async () => {
    const upstream = await provider((response) => { textTurn(response) })
    running.push(upstream)
    const adapter = adapterFor(
      routeFor(upstream.url, { models: [{ id: 'm', capabilities: { modalities: ['text', 'image'] } }] }),
      () => Promise.resolve('sk-test'),
      () => attachmentStore(),
    )
    await collect(adapter.stream(request({
      messages: [
        user([text('read it')], 'u1'),
        assistant([toolCall('call_a', 'read_image', '{}')], {}, 'a1'),
        toolResultWith('call_a', [text('the picture'), image('sha256:a')], { id: 'r1' }),
      ],
    })))
    expect(upstream.bodies[0]?.messages).toEqual([
      { role: 'user', content: 'read it' },
      {
        role: 'assistant',
        tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'read_image', arguments: '{}' } }],
      },
      {
        role: 'tool',
        tool_call_id: 'call_a',
        content: [
          { type: 'text', text: 'the picture' },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${Buffer.alloc(4).toString('base64')}` } },
        ],
      },
    ])
  })

  it('fails an image request without a mounted attachment provider, before the endpoint sees it', async () => {
    const upstream = await provider((response) => { textTurn(response) })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url, { models: [{ id: 'm', capabilities: { modalities: ['image'] } }] }))
    const failure = await collect(adapter.stream(request({ messages: [user([image('sha256:a')], 'u1')] })))
      .catch((error: unknown) => error)
    expect(String(failure)).toContain('no attachment provider is mounted')
    expect(upstream.bodies).toHaveLength(0)
  })

  it('streams a text turn through the configured endpoint', async () => {
    const upstream = await provider((response) => { textTurn(response) })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url))
    const chunks = await collect(adapter.stream(request({ messages: [system('be brief'), user([text('hi')])] })))
    expect(chunks).toEqual([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'hello' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'hello' } },
      { type: 'usage', usage: { inputTokens: 3, outputTokens: 1, totalTokens: 4 } },
      { type: 'finish', reason: { kind: 'stop' }, replayState: replayOf([null]) },
    ])
    expect(upstream.bodies[0]).toMatchObject({
      model: 'm',
      stream: true,
      messages: [{ role: 'system', content: 'be brief' }, { role: 'user', content: 'hi' }],
    })
    // Harness attribution still travels on every request.
    expect(String(upstream.headers[0]?.['user-agent'])).toContain('deepseek-harness')
  })

  it('measures prefix reuse across the turns it streamed', async () => {
    let call = 0
    const upstream = await provider((response) => {
      call += 1
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      frame(response, { choices: [{ finish_reason: null, delta: { content: 'hi' } }] })
      frame(response, {
        choices: [{ finish_reason: 'stop', delta: {} }],
        usage: call === 1
          ? { prompt_tokens: 1000, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 800 } }
          : { prompt_tokens: 1600, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 1000 } },
      })
      frame(response, '[DONE]')
      response.end()
    })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url))
    await collect(adapter.stream(oneShot()))
    // The chat wire reports a cache-inclusive prompt: 800 of the first 1000 came
    // from cache, but nothing preceded it, so the reuse rate is not measurable.
    const first = adapter.reuse.of('gateway', 'm')
    expect(first).toMatchObject({ turns: 1, promptTokens: 1000, cachedTokens: 800, freshTokens: 200, share: 0.8 })
    expect(first?.rate).toBeUndefined()
    expect(first?.difference).toBeUndefined()
    await collect(adapter.stream(oneShot()))
    // The second turn's whole previous prompt came back, and it cost 1600.
    expect(adapter.reuse.of('gateway', 'm')).toMatchObject({
      turns: 2, promptTokens: 2600, cachedTokens: 1800, freshTokens: 800, reusableTokens: 1000, rate: 1, difference: 0,
    })
    expect(adapter.reuse.of('gateway')?.turns).toBe(2)
    expect(adapter.reuse.of('absent')).toBeUndefined()
  })

  it('reads a null usage report as no report yet, not as a broken one', async () => {
    // Gateways such as mify put `"usage": null` on every content chunk and the
    // real counts on the terminal one. Reading the null as a malformed report
    // would fail a turn whose response was a clean 200.
    const upstream = await provider((response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      frame(response, { choices: [{ finish_reason: null, delta: { content: 'hi' } }], usage: null })
      frame(response, { choices: [{ finish_reason: 'stop', delta: {} }], usage: { prompt_tokens: 5, completion_tokens: 2 } })
      frame(response, '[DONE]')
      response.end()
    })
    running.push(upstream)
    const chunks = await collect(adapterFor(routeFor(upstream.url)).stream(oneShot()))
    expect(chunks).toEqual([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'hi' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'hi' } },
      { type: 'usage', usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } },
      { type: 'finish', reason: { kind: 'stop' }, replayState: replayOf([null]) },
    ])
  })

  it('streams a text turn through an anthropic-messages route', async () => {
    const upstream = await provider((response) => { messagesTurn(response) })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url, {
      interfaceType: 'anthropic-messages',
      models: [{ id: 'm', defaults: { maxTokens: 512 } }],
    }))
    const chunks = await collect(adapter.stream(request({
      messages: [system('be brief'), user([text('hi')])],
    })))
    expect(chunks).toEqual([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'hello' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'hello' } },
      { type: 'usage', usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 } },
      { type: 'finish', reason: { kind: 'stop' }, replayState: replayOf([null]) },
    ])
    // This protocol has its own path, its own required cap, and its own headers.
    expect(upstream.paths[0]).toBe('/v1/messages')
    expect(upstream.bodies[0]).toMatchObject({
      model: 'm',
      max_tokens: 512,
      stream: true,
      system: 'be brief',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    })
    expect(upstream.headers[0]?.['x-api-key']).toBe('sk-test')
    // A Messages credential also travels in the Bearer spelling a gateway may expect.
    expect(upstream.headers[0]?.authorization).toBe('Bearer sk-test')
  })

  it('answers a Messages call whose result never landed, so the endpoint accepts it', async () => {
    const upstream = await provider((response) => { messagesTurn(response) })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url, { interfaceType: 'anthropic-messages' }))
    await collect(adapter.stream(request({
      messages: [assistant([toolCall('toolu_a', 'shell', '{}')]), toolResult('toolu_b', 'stray')],
    })))
    expect(upstream.bodies[0]?.messages).toEqual([
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_a', name: 'shell', input: {} }] },
      {
        role: 'user',
        content: [{
          type: 'tool_result',
          tool_use_id: 'toolu_a',
          content: [{ type: 'text', text: 'Tool result missing: this call did not complete.' }],
        }],
      },
    ])
  })

  it('streams a text turn through an openai-responses route', async () => {
    const upstream = await provider((response) => { responsesTurn(response) })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url, {
      interfaceType: 'openai-responses',
      models: [{ id: 'm', maxTokens: 512 }],
    }))
    const chunks = await collect(adapter.stream(request({ messages: [system('be brief'), user([text('hi')])] })))
    expect(chunks).toEqual([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'hello' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'hello' } },
      { type: 'usage', usage: { inputTokens: 2, outputTokens: 2, totalTokens: 5, cacheReadTokens: 1 } },
      { type: 'finish', reason: { kind: 'stop' }, replayState: replayOf([null]) },
    ])
    expect(upstream.paths[0]).toBe('/v1/responses')
  })

  it('drops a call whose result never landed from the Responses history', async () => {
    const upstream = await provider((response) => { responsesTurn(response) })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url, { interfaceType: 'openai-responses' }))
    await collect(adapter.stream(request({
      messages: [assistant([toolCall('call_a', 'shell', '{}')]), toolResult('call_b', 'stray')],
    })))
    // The orphan result is dropped, and the call it never answered is repaired
    // with the placeholder result instead of arriving unpaired.
    const input = upstream.bodies[0]?.input as Array<Record<string, unknown>> | undefined
    const text = JSON.stringify(input ?? [])
    expect(text).not.toContain('stray')
    expect(text).toContain('Tool result missing')
  })

  it('describes routes and models from the profile alone', async () => {
    const adapter = adapterFor(routeFor('http://127.0.0.1:1/v1', {
      displayName: 'Acme Gateway',
      models: [{ id: 'm', name: 'Acme One', contextWindow: 4096, maxTokens: 512, capabilities: { effort: ['low', 'high'] } }],
    }))
    expect(adapter.providerInfo('gateway')).toEqual({ id: 'gateway', name: 'Acme Gateway' })
    expect(await adapter.listModels('gateway')).toEqual([
      { provider: 'gateway', id: 'm', name: 'Acme One', inputModalities: ['text'], outputModalities: ['text'] },
    ])
    expect(await adapter.resolveModel('gateway', 'm')).toMatchObject({
      provider: 'gateway',
      id: 'm',
      context: { contextWindow: 4096 },
      reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] },
    })
    // A model's own capacity is what it can answer, not what every request asks
    // for: only a configured request default is materialized for the caller.
    expect(await adapter.resolveModel('gateway', 'm')).not.toHaveProperty('defaultMaxTokens')
    const defaulting = adapterFor(routeFor('http://127.0.0.1:1/v1', {
      models: [{ id: 'm', contextWindow: 4096, maxTokens: 512, defaults: { maxTokens: 256 } }],
    }))
    expect(await defaulting.resolveModel('gateway', 'm')).toMatchObject({ defaultMaxTokens: 256 })
    // A model the family table speaks for publishes the family's default level.
    expect(await adapter.resolveModel('gateway', 'claude-opus-5-5')).toMatchObject({
      reasoning: { defaultEffort: 'medium' },
    })
    expect(await adapter.resolveModel('gateway', 'unlisted')).toMatchObject({ id: 'unlisted', context: { contextWindow: 256_000 } })
    // Every route states what its answers may carry: text, and only text.
    expect(await adapter.resolveModel('gateway', 'm')).toMatchObject({ outputModalities: ['text'] })
    // Mid-history capabilities are declared only where they were declared: a
    // route that named none keeps the harness restating prompt and tools.
    expect(await adapter.resolveModel('gateway', 'm')).not.toHaveProperty('systemPromptUpdate')
    expect(await adapter.resolveModel('gateway', 'm')).not.toHaveProperty('toolUpdate')
    expect(adapter.providerInfo('elsewhere')).toEqual({ id: 'elsewhere', name: 'elsewhere' })
    expect(await adapter.listModels('elsewhere')).toEqual([])
    expect(adapter.providerRetryPolicy('gateway')).toMatchObject({ mode: 'normal' })
    expect(adapter.providerRetryPolicy('elsewhere')).toBeUndefined()
  })

  it('declares the mid-history capabilities a Messages route named', async () => {
    const adapter = adapterFor(routeFor('http://127.0.0.1:1/v1', {
      interfaceType: 'anthropic-messages',
      models: [{
        id: 'm',
        capabilities: { systemPromptUpdate: 'in-history', toolUpdate: 'addition-only' },
      }],
    }))
    expect(await adapter.resolveModel('gateway', 'm')).toMatchObject({
      systemPromptUpdate: 'in-history',
      toolUpdate: 'addition-only',
    })
  })

  it('prices surface images for a route that declared its accounting', () => {
    const adapter = adapterFor(routeFor('http://127.0.0.1:1/v1', {
      models: [{
        id: 'm',
        capabilities: { modalities: ['text', 'image'] },
        imageTokens: { kind: 'area', per: 750 },
      }, { id: 'plain' }, { id: 'undeclared', capabilities: { modalities: ['text', 'image'] } }],
    }))
    const occurrence = image('sha256:a', { width: 1500, height: 750 }) as ImageBlock
    expect(adapter.imageRequestPricing('gateway', 'm')?.priceImages([occurrence]))
      .toEqual([{ visualTokens: 1500, text: '' }])
    // A text-only route prices the substitution the runtime performs, an image
    // route that declared no accounting answers nothing — which leaves the
    // meter's own heuristic in place — and an unknown route answers nothing.
    expect(adapter.imageRequestPricing('gateway', 'plain')?.priceImages([occurrence])
      .map(price => price.visualTokens)).toEqual([0])
    expect(adapter.imageRequestPricing('gateway', 'undeclared')).toBeUndefined()
    expect(adapter.imageRequestPricing('gone', 'm')).toBeUndefined()
  })

  it('serves a route that stops being configured with a named refusal', async () => {
    const adapter = adapterFor(routeFor('http://127.0.0.1:1/v1'))
    await expect(collect(adapter.stream(request({ provider: 'gone' })))).rejects.toMatchObject({ code: 'INVALID_CONFIG' })
    await expect(adapter.resolveModel('gone', 'm')).rejects.toMatchObject({ code: 'INVALID_CONFIG' })
    await expect(adapter.prepareCall('gone', 'm')).rejects.toMatchObject({ code: 'INVALID_CONFIG' })
  })

  it('dispatches a prepared call against the endpoint its preparation captured', async () => {
    const first = await provider((response) => { textTurn(response, 'first') })
    const second = await provider((response) => { textTurn(response, 'second') })
    running.push(first, second)
    let current = routeFor(first.url)
    const adapter = adapterFor(() => current)
    const prepared = await adapter.prepareCall('gateway', 'm')
    current = routeFor(second.url)
    const chunks = []
    for await (const chunk of prepared.stream(request({ messages: [user([text('hi')])] }))) chunks.push(chunk)
    expect(chunks).toContainEqual({ type: 'text-delta', index: 0, text: 'first' })
    expect(first.bodies).toHaveLength(1)
    expect(second.bodies).toHaveLength(0)
  })

  it('classifies a provider HTTP failure and keeps its retry hint', async () => {
    const upstream = await provider((response) => {
      response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '3' })
      response.end(JSON.stringify({ error: { message: 'slow down', type: 'rate_limit_error' } }))
    })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url))
    await expect(collect(adapter.stream(oneShot()))).rejects.toMatchObject({
      code: 'RATE_LIMIT',
      failure: { status: 429, providerRetryAfterMs: 3000 },
    })
  })

  it('reports an rejected credential as a provider auth failure', async () => {
    const upstream = await provider((response) => {
      response.writeHead(401, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'bad key' } }))
    })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url))
    await expect(collect(adapter.stream(oneShot()))).rejects.toMatchObject({ code: 'AUTH', failure: { status: 401 } })
  })

  it('reports a non-JSON gateway failure with its status', async () => {
    const upstream = await provider((response) => {
      response.writeHead(502, { 'content-type': 'text/plain' })
      response.end('bad gateway')
    })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url))
    await expect(collect(adapter.stream(oneShot()))).rejects.toMatchObject({ code: 'TRANSPORT' })
  })

  it('reports an oversized prompt as the code compaction reacts to', async () => {
    const upstream = await provider((response) => {
      response.writeHead(400, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'prompt is too long: 208310 tokens > 200000 maximum' } }))
    })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url))
    await expect(collect(adapter.stream(oneShot()))).rejects.toMatchObject({ code: 'CONTEXT_WINDOW_EXCEEDED' })
  })

  it('ends a stalled stream with a timeout instead of holding the turn open', async () => {
    const upstream = await provider((response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      frame(response, { choices: [{ finish_reason: null, delta: { content: 'partial' } }] })
      // Heartbeat comments keep the socket alive without carrying progress.
      const beat = setInterval(() => { response.write(': ping\n\n') }, 5)
      response.on('close', () => { clearInterval(beat) })
    })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url, { streamIdleTimeoutMs: 60 }))
    await expect(collect(adapter.stream(oneShot()))).rejects.toMatchObject({ code: 'TIMEOUT' })
  })

  it('reports caller cancellation as an aborted request', async () => {
    const upstream = await provider((response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      frame(response, { choices: [{ finish_reason: null, delta: { content: 'partial' } }] })
    })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url))
    const controller = new AbortController()
    const stream = adapter.stream(request({ signal: controller.signal }))
    const pending = collect(stream)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'ABORTED' })
  })

  it('reports the request-image projection its serializer uses', () => {
    const source = {
      attachmentId: ('sha256:' + 'a'.repeat(64)) as ImageAttachmentRef['attachmentId'],
      mediaType: 'image/png' as const,
      bytes: 3 * 1024 * 1024,
      width: 2400,
      height: 1080,
    }
    const profile = routeFor('http://127.0.0.1:1/v1', {
      models: [{
        id: 'shot',
        capabilities: { modalities: ['text', 'image'] },
        imagePixelBudget: 'low',
        imageTokens: { kind: 'area', per: 750 },
      }],
    })
    const adapter = adapterFor(profile)
    const target = adapter.imageRequestTarget('gateway', 'shot', source)
    // The seam answer is the projection the request path asks the attachment
    // provider for: the model's declared pixel budget, not the normalized image
    // (which would describe a request the endpoint never receives).
    expect(target.width).toBeLessThan(source.width)
    expect(target.height).toBeLessThan(source.height)
    expect(target.width * target.height).toBeLessThanOrEqual(512 * 512)
    expect(target.maxImageBytes).toBe(2 * 1024 * 1024)
    // Token pricing measures the same occurrence in the same projection.
    const occurrence = image('sha256:a', source) as ImageBlock
    expect(adapter.imageRequestPricing('gateway', 'shot')?.priceImages([occurrence]))
      .toEqual([{ visualTokens: Math.ceil(target.width * target.height / 750), text: '' }])
    expect(() => adapter.imageRequestTarget('gone', 'shot', source)).toThrowError(/not configured/)
  })

  it('settles a timeout without waiting for an abandoned request to drain', async () => {
    const adapter = adapterFor(routeFor('http://127.0.0.1:1/v1', { streamIdleTimeoutMs: 30 }))
    let drained = false
    const stalled: AsyncIterableIterator<never> = {
      [Symbol.asyncIterator]() { return this },
      next: () => new Promise<IteratorResult<never>>(() => {}),
      return: () => {
        drained = true
        return new Promise<IteratorResult<never>>(() => {})
      },
    }
    // The request transport is the private seam where a stalled body read
    // lives; a demand that never settles with a drain that never resolves is
    // the undici case the watchdog and a detached cleanup must outlive.
    Reflect.set(adapter, 'request', () => stalled)
    const started = Date.now()
    await expect(collect(adapter.stream(oneShot()))).rejects.toMatchObject({ code: 'TIMEOUT' })
    expect(drained).toBe(true)
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('serves a route whose profile names no credential', async () => {
    const upstream = await provider((response, body) => { void body; textTurn(response, 'anonymous') })
    running.push(upstream)
    const adapter = adapterFor(routeFor(upstream.url), () => Promise.resolve(undefined))
    const chunks = await collect(adapter.stream(oneShot()))
    expect(chunks).toContainEqual({ type: 'text-delta', index: 0, text: 'anonymous' })
    expect(upstream.headers[0]?.authorization).toBeUndefined()
  })
})
