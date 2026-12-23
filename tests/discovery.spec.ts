/**
 * Endpoint interrogation: the listing shapes, the protocol-specific endpoint
 * and credentials, the bounded read, and the discovery handler's draft-over-
 * stored precedence.
 */
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import * as LlmOwcProfiles from '../src/index.ts'
import { discoverEndpointModels, sameEndpoint } from '../src/discovery.ts'

/** One request an interrogation endpoint received. */
interface RecordedRequest {
  readonly method: string
  readonly path: string
  readonly headers: IncomingMessage['headers']
}

/** One local endpoint that records the listing requests it receives. */
interface Endpoint {
  readonly url: string
  readonly requests: RecordedRequest[]
  close: () => Promise<void>
}

/** Start one local endpoint answering through the handler. */
async function startEndpoint(handler: (response: ServerResponse, request: RecordedRequest) => void): Promise<Endpoint> {
  const requests: RecordedRequest[] = []
  const server = createServer((incoming, outgoing) => {
    const recorded: RecordedRequest = {
      method: incoming.method ?? '',
      path: incoming.url ?? '',
      headers: incoming.headers,
    }
    requests.push(recorded)
    incoming.on('data', () => {})
    incoming.on('end', () => { handler(outgoing, recorded) })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the endpoint did not bind a port')
  let closed: Promise<void> | undefined
  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    requests,
    // Closing twice is what a test that shuts its endpoint down itself needs,
    // and the second call has nothing left to wait for.
    close: () => closed ??= new Promise<void>((resolve, reject) => {
      server.closeAllConnections()
      server.close((error) => {
        if (error === undefined || (error as { code?: string }).code === 'ERR_SERVER_NOT_RUNNING') resolve()
        else reject(error)
      })
    }),
  }
}

const running: Endpoint[] = []
const contexts: Context[] = []

/** Start one endpoint the test's cleanup owns. */
async function serving(handler: (response: ServerResponse, request: RecordedRequest) => void): Promise<Endpoint> {
  const endpoint = await startEndpoint(handler)
  running.push(endpoint)
  return endpoint
}

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await Promise.all(running.splice(0).map(endpoint => endpoint.close()))
  vi.unstubAllEnvs()
})

/** Answer one listing request with a JSON body. */
function json(response: ServerResponse, body: unknown, status = 200): void {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

/** Mount the plugin over the real LLM service with one provider profile. */
async function pluginWith(providers: Record<string, LlmOwcProfiles.OwcProviderProfile>): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(LlmOwcProfiles, { providers })
  return ctx
}

/** The settings namespace the mounted plugin registered its discovery under. */
function namespaceOf(ctx: Context): string {
  const namespace = ctx.llm.listConfigurableProviders()[0]?.settingsNs
  if (namespace === undefined) throw new Error('the plugin declared no configurable provider')
  return namespace
}

describe('endpoint identity', () => {
  it('reads one endpoint through the spellings a profile and a draft use', () => {
    expect(sameEndpoint('https://api.test/v1', 'https://api.test/v1')).toBe(true)
    expect(sameEndpoint('https://api.test/v1/', 'https://api.test/v1')).toBe(true)
    expect(sameEndpoint(' https://api.test/v1 ', 'https://api.test/v1')).toBe(true)
    expect(sameEndpoint('https://api.test/v1', 'https://api.test/v1/other')).toBe(false)
    expect(sameEndpoint('https://api.test/v1', 'https://api.test:8443/v1')).toBe(false)
    expect(sameEndpoint('https://api.test/v1', 'https://other.test/v1')).toBe(false)
  })
})

describe('draft interrogation', () => {
  it('reads a standard listing and asks the endpoint LLM vocabulary', async () => {
    const upstream = await serving(response => json(response, {
      data: [
        { id: 'alpha', name: 'Alpha', context_length: 8192, max_tokens: 1024 },
        { id: 'beta', display_name: 'Beta', context_window: 4096, max_output_tokens: 512 },
      ],
    }))
    await expect(discoverEndpointModels(upstream.url)).resolves.toEqual([
      // Capacities come from the spellings the library reads — `context_length`
      // among them since 0.2.0 — and a listing that states one it does not read
      // still yields the model itself.
      { id: 'alpha', name: 'Alpha', contextWindow: 8192, maxTokens: 1024 },
      { id: 'beta', name: 'Beta', contextWindow: 4096, maxTokens: 512 },
    ])
    expect(upstream.requests[0]).toMatchObject({ method: 'GET', path: '/models' })
  })

  it('reads a models-map listing and answers an empty one with no models', async () => {
    const mapped = await serving(response => json(response, {
      models: { alpha: { id: 'alpha' }, beta: { model: 'beta', name: 'Beta' } },
    }))
    await expect(discoverEndpointModels(mapped.url)).resolves.toEqual([
      { id: 'alpha' },
      { id: 'beta', name: 'Beta' },
    ])
    const empty = await serving(response => json(response, { data: [] }))
    await expect(discoverEndpointModels(empty.url)).resolves.toEqual([])
  })

  it('sends bearer auth for the OpenAI-compatible protocols', async () => {
    const upstream = await serving(response => json(response, { data: [] }))
    await discoverEndpointModels(upstream.url, 'sk-test')
    await discoverEndpointModels(upstream.url, 'sk-responses', undefined, { api: 'openai-responses' })
    expect(upstream.requests.map(request => request.path)).toEqual(['/models', '/models'])
    expect(upstream.requests[0]?.headers.authorization).toBe('Bearer sk-test')
    expect(upstream.requests[1]?.headers.authorization).toBe('Bearer sk-responses')
  })

  it('interrogates a decision route with bearer auth through the library', async () => {
    const upstream = await serving(response => json(response, { data: [{ id: 'decision-model' }] }))
    await expect(discoverEndpointModels(upstream.url, 'sk-dec', undefined, { api: 'systemone' }))
      .resolves.toEqual([{ id: 'decision-model' }])
    await expect(discoverEndpointModels(upstream.url, 'sk-dec2', undefined, { api: 'openai-decisions' }))
      .resolves.toEqual([{ id: 'decision-model' }])
    expect(upstream.requests.map(request => request.path)).toEqual(['/models', '/models'])
    expect(upstream.requests[0]?.headers.authorization).toBe('Bearer sk-dec')
    expect(upstream.requests[1]?.headers.authorization).toBe('Bearer sk-dec2')
  })

  it('interrogates an Anthropic route with its own credential spelling', async () => {
    const upstream = await serving(response => json(response, {
      data: [{ id: 'claude-x', display_name: 'Claude X' }],
    }))
    await expect(discoverEndpointModels(`${upstream.url}/v1`, 'sk-ant', undefined, { api: 'anthropic-messages' }))
      .resolves.toEqual([{ id: 'claude-x', name: 'Claude X' }])
    expect(upstream.requests[0]?.path).toBe('/v1/models')
    expect(upstream.requests[0]?.headers['x-api-key']).toBe('sk-ant')
    expect(upstream.requests[0]?.headers['anthropic-version']).toBe('2023-06-01')
  })

  it("carries the draft's own headers and keeps harness attribution", async () => {
    const upstream = await serving(response => json(response, { data: [] }))
    await discoverEndpointModels(upstream.url, undefined, undefined, { headers: { 'x-tenant': 'acme' } })
    expect(upstream.requests[0]?.headers['x-tenant']).toBe('acme')
    expect(upstream.requests[0]?.headers['user-agent']).toMatch(/deepseek-harness\//u)
  })

  it('interrogates a Gemini route with its own credential spelling and listing shape', async () => {
    const upstream = await serving(response => json(response, {
      models: [{
        name: 'models/gemini-4',
        displayName: 'Gemini 3 Pro',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
      }],
    }))
    await expect(discoverEndpointModels(upstream.url, 'goog-key', undefined, { api: 'google-generative-ai' }))
      .resolves.toEqual([{
        id: 'gemini-4',
        // The listing names the model `models/gemini-4` and labels it; the id
        // is stripped, the label is what a surface shows.
        name: 'Gemini 3 Pro',
        contextWindow: 1048576,
        maxTokens: 65536,
      }])
    expect(upstream.requests[0]?.path).toBe('/models')
    expect(upstream.requests[0]?.headers['x-goog-api-key']).toBe('goog-key')
  })

  it('refuses a protocol whose listing this plugin does not carry', async () => {
    // The library's own name for Gemini is not this adapter's spelling: a draft
    // naming it is refused with the names a profile may use.
    await expect(discoverEndpointModels('http://127.0.0.1:1', undefined, undefined, { api: 'gemini-generate-content' }))
      .rejects.toMatchObject({ code: 'INVALID_CONFIG' })
    await expect(discoverEndpointModels('http://127.0.0.1:1', undefined, undefined, { api: 'gemini-generate-content' }))
      .rejects.toThrow(/google-generative-ai/u)
  })

  it('reports a rejected interrogation in the harness vocabulary', async () => {
    const upstream = await serving((response) => {
      response.writeHead(401, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'bad key' } }))
    })
    await expect(discoverEndpointModels(upstream.url)).rejects.toMatchObject({
      code: 'AUTH',
      failure: { status: 401 },
    })
  })

  it('reports a listing that is not a readable answer as a discovery failure', async () => {
    // A 200 with a body no listing parser accepts is not the operator's request
    // being wrong, and not the transport failing either: it is the endpoint
    // being unreadable, which is the code a settings surface reports as such.
    const upstream = await serving((response) => {
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end('<html>not a listing</html>')
    })
    await expect(discoverEndpointModels(upstream.url)).rejects.toMatchObject({ code: 'DISCOVERY_FAILED' })
  })

  it('reports caller cancellation as aborted', async () => {
    const upstream = await serving(() => { /* never answers within this test */ })
    const controller = new AbortController()
    controller.abort()
    await expect(discoverEndpointModels(upstream.url, undefined, controller.signal))
      .rejects.toMatchObject({ code: 'ABORTED' })
  })

  it('leaves no unobserved request behind a cancelled discovery', async () => {
    const upstream = await serving(() => { /* never answers within this test */ })
    const rejected: unknown[] = []
    const listener = (reason: unknown): void => { rejected.push(reason) }
    process.on('unhandledRejection', listener)
    try {
      const controller = new AbortController()
      controller.abort()
      await expect(discoverEndpointModels(upstream.url, undefined, controller.signal))
        .rejects.toMatchObject({ code: 'ABORTED' })
      // The library's request outlives the caller's cancellation, so it is
      // still in flight here; closing the endpoint makes it fail, and that
      // failure has to be observed rather than surface in the host's process.
      await upstream.close()
      await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
      expect(rejected).toEqual([])
    } finally {
      process.off('unhandledRejection', listener)
    }
  })
})

describe('the plugin discovery handler', () => {
  it("interrogates the drafted endpoint, carrying the stored route's headers", async () => {
    const stored = await serving(response => json(response, { data: [{ id: 'stored' }] }))
    const ctx = await pluginWith({
      gateway: {
        interfaceType: 'openai-chat-completions',
        baseURL: `${stored.url}/v1`,
        headers: { 'x-tenant': 'acme' },
        models: [],
      },
    })
    // The draft names the route's own endpoint, so what the route configured
    // travels with the interrogation.
    await expect(ctx.llm.discoverModels(namespaceOf(ctx), { provider: 'gateway', baseURL: `${stored.url}/v1` }))
      .resolves.toEqual([{ id: 'stored' }])
    expect(stored.requests[0]?.headers['x-tenant']).toBe('acme')
  })

  it('withholds what the route stored from an endpoint the route does not declare', async () => {
    // A surface edits the endpoint field, and the saved route is never asked
    // for its secrets to be sent to a host it does not name: the draft's own
    // one-shot key is the only credential that reaches it.
    const stored = await serving(response => json(response, { data: [{ id: 'stored' }] }))
    const draft = await serving(response => json(response, { data: [{ id: 'draft' }] }))
    const ctx = await pluginWith({
      gateway: {
        interfaceType: 'openai-chat-completions',
        baseURL: stored.url,
        headers: { 'x-tenant': 'acme' },
        apiKey: 'stored-key',
        models: [],
      },
    })
    const namespace = namespaceOf(ctx)
    await expect(ctx.llm.discoverModels(namespace, { provider: 'gateway', baseURL: draft.url }))
      .resolves.toEqual([{ id: 'draft' }])
    expect(stored.requests).toHaveLength(0)
    expect(draft.requests[0]?.headers['x-tenant']).toBeUndefined()
    expect(draft.requests[0]?.headers.authorization).toBeUndefined()
    // A key the person typed belongs to the draft, and reaches the draft.
    await ctx.llm.discoverModels(namespace, { provider: 'gateway', baseURL: draft.url, apiKey: 'typed-key' })
    expect(draft.requests[1]?.headers.authorization).toBe('Bearer typed-key')
    expect(draft.requests[1]?.headers['x-tenant']).toBeUndefined()
  })

  it('honours a drafted protocol over the stored one', async () => {
    const upstream = await serving(response => json(response, { data: [] }))
    const ctx = await pluginWith({
      gateway: { interfaceType: 'openai-chat-completions', baseURL: upstream.url, models: [] },
    })
    await ctx.llm.discoverModels(namespaceOf(ctx), { provider: 'gateway', api: 'anthropic-messages' })
    // The listing is joined onto the drafted endpoint exactly as a request
    // would be, so a base that names its version segment lists under it.
    expect(upstream.requests[0]?.path).toBe('/models')
    expect(upstream.requests[0]?.headers['anthropic-version']).toBe('2023-06-01')
  })

  it('lets a one-shot key win over the stored credential and trims it', async () => {
    const upstream = await serving(response => json(response, { data: [{ id: 'm' }] }))
    const ctx = await pluginWith({
      gateway: {
        interfaceType: 'openai-chat-completions',
        baseURL: upstream.url,
        apiKey: 'stored-key',
        models: [],
      },
    })
    await ctx.llm.discoverModels(namespaceOf(ctx), { provider: 'gateway', apiKey: '  typed-key  ' })
    expect(upstream.requests[0]?.headers.authorization).toBe('Bearer typed-key')
    await expect(ctx.llm.discoverModels(namespaceOf(ctx), { provider: 'gateway', apiKey: '   ' }))
      .rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' })
  })

  it('routes a stored Anthropic profile to its native listing', async () => {
    const upstream = await serving(response => json(response, { data: [{ id: 'claude-x', display_name: 'Claude X' }] }))
    const ctx = await pluginWith({
      gateway: { interfaceType: 'anthropic-messages', baseURL: `${upstream.url}/v1`, apiKey: 'sk-ant', models: [] },
    })
    await expect(ctx.llm.discoverModels(namespaceOf(ctx), { provider: 'gateway' }))
      .resolves.toEqual([{ id: 'claude-x', name: 'Claude X' }])
    expect(upstream.requests[0]?.path).toBe('/v1/models')
    expect(upstream.requests[0]?.headers['x-api-key']).toBe('sk-ant')
  })

  it('resolves a stored credential reference through the launch environment', async () => {
    vi.stubEnv('OWC_DISCOVERY_KEY', 'env-key')
    const upstream = await serving(response => json(response, { data: [] }))
    const ctx = await pluginWith({
      gateway: {
        interfaceType: 'openai-chat-completions',
        baseURL: upstream.url,
        apiKeyEnv: 'OWC_DISCOVERY_KEY',
        models: [],
      },
    })
    await ctx.llm.discoverModels(namespaceOf(ctx), { provider: 'gateway' })
    expect(upstream.requests[0]?.headers.authorization).toBe('Bearer env-key')
  })

  it('probes a draft endpoint for a route no profile declares, and refuses one without an endpoint', async () => {
    const upstream = await serving(response => json(response, { data: [{ id: 'candidate' }] }))
    const ctx = await pluginWith({
      gateway: { interfaceType: 'openai-chat-completions', baseURL: upstream.url, models: [] },
    })
    const namespace = namespaceOf(ctx)
    await expect(ctx.llm.discoverModels(namespace, { provider: 'elsewhere', baseURL: upstream.url }))
      .resolves.toEqual([{ id: 'candidate' }])
    await expect(ctx.llm.discoverModels(namespace, { provider: 'elsewhere' }))
      .rejects.toMatchObject({ code: 'INVALID_CONFIG' })
  })
})
