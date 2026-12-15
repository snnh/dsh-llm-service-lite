/**
 * Failure translation: the harness codes a recovery policy routes on, derived
 * from the facts the library exposes rather than from its own code alone.
 */
import { describe, expect, it } from 'vitest'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { LLMError } from '@snnh/llm-api'
import { translateFailure } from '../src/failure.ts'

/** The harness failure one library failure becomes. */
const translated = (
  code: ConstructorParameters<typeof LLMError>[0],
  message: string,
  options: ConstructorParameters<typeof LLMError>[2] = {},
): LlmError => translateFailure(new LLMError(code, message, options), 'gateway')

describe('status classification', () => {
  it('routes a rejected credential to auth', () => {
    expect(translated('MISSING_CREDENTIAL', 'bad key', { status: 401 })).toMatchObject({
      code: 'AUTH',
      failure: { status: 401 },
    })
    expect(translated('MISSING_CREDENTIAL', 'forbidden', { status: 403 }).code).toBe('AUTH')
  })

  it('splits a provider rate limit from an exhausted balance', () => {
    // The library names which of the two a 429 or a 403 is; the status alone
    // cannot, and the harness holds one and repeats the other.
    expect(translated('RATE_LIMITED', 'slow down', { status: 429 })).toMatchObject({
      code: 'RATE_LIMIT',
      failure: { status: 429 },
    })
    expect(translated('QUOTA_EXHAUSTED', 'Insufficient balance', { status: 429 }).code).toBe('QUOTA')
    expect(translated('QUOTA_EXHAUSTED', 'quota exhausted', { status: 403 }).code).toBe('QUOTA')
    // The deprecated ambiguous code still reads by status and wording.
    expect(translated('QUOTA', 'rate limited', { status: 429 }).code).toBe('RATE_LIMIT')
    expect(translated('QUOTA', 'Insufficient balance', { status: 429 }).code).toBe('QUOTA')
    expect(translated('QUOTA', 'payment required', { status: 402 }).code).toBe('QUOTA')
    // A quota wording outranks a 401/403 status: an exhausted balance announced
    // as an auth refusal must still be held, not repeated as AUTH.
    expect(translated('QUOTA', 'Insufficient balance', { status: 401 }).code).toBe('QUOTA')
  })

  it('redacts token-shaped spans an upstream error may echo', () => {
    const echoed = translateFailure(
      new LLMError('MISSING_CREDENTIAL', 'rejected header Authorization: Bearer sk-secret-value-123 and apiKey=abc123', { status: 401 }),
      'gateway',
    )
    expect(echoed.message).toContain('Authorization: [redacted]')
    expect(echoed.message).toContain('apiKey: [redacted]')
    expect(echoed.message).not.toContain('sk-secret-value-123')
    expect(echoed.message).not.toContain('Bearer sk-secret')
    const blob = 'A'.repeat(64)
    const long = translateFailure(new LLMError('TRANSPORT', `bad payload ${blob}`), 'gateway')
    expect(long.message).toContain('[redacted]')
    expect(long.message).not.toContain(blob)
  })

  it('recognises an oversized prompt beyond the library wordings', () => {
    expect(translated('INVALID_REQUEST', 'prompt is too long: 208310 tokens > 200000 maximum', { status: 400 }).code)
      .toBe('CONTEXT_WINDOW_EXCEEDED')
    expect(translated('INVALID_REQUEST', 'request_too_large', { status: 413 }).code).toBe('CONTEXT_WINDOW_EXCEEDED')
    expect(translated('INVALID_REQUEST', 'maximum context length is 8192 tokens', { status: 400 }).code)
      .toBe('CONTEXT_WINDOW_EXCEEDED')
  })

  it('keeps a transport, a server, and a rejected request apart', () => {
    expect(translated('TRANSPORT', 'gateway timeout', { status: 504 }).code).toBe('TRANSPORT')
    expect(translated('TRANSPORT', 'boom', { status: 503 }).code).toBe('SERVER')
    expect(translated('INVALID_REQUEST', 'bad request', { status: 400 }).code).toBe('INVALID_REQUEST')
    expect(translated('INVALID_REQUEST', 'nope', { status: 418 }).code).toBe('HTTP_418')
  })

  it('carries the provider retry hint', () => {
    expect(translated('QUOTA', 'slow down', { status: 429, retryAfterMs: 3000 }).failure)
      .toMatchObject({ status: 429, providerRetryAfterMs: 3000 })
  })
})

describe('failures without a status', () => {
  it('keeps the codes the library raises itself', () => {
    expect(translated('MISSING_CREDENTIAL', 'no env').code).toBe('MISSING_CREDENTIAL')
    expect(translated('INVALID_CONFIG', 'no provider').code).toBe('INVALID_CONFIG')
    expect(translated('UNKNOWN_MODEL', 'no model').code).toBe('UNKNOWN_MODEL')
    expect(translated('EMPTY_RESPONSE', 'empty').code).toBe('EMPTY_RESPONSE')
    expect(translated('TRANSPORT', 'socket closed').code).toBe('TRANSPORT')
    expect(translated('UNSUPPORTED_FEATURE', 'not on this wire').code).toBe('UNSUPPORTED_OPTION')
    expect(translated('ABORTED', 'cancelled').code).toBe('ABORTED')
  })

  it('repeats a tool call whose arguments never became JSON', () => {
    // The harness repeats this code by default; the library names the condition
    // with a code, and a truncated argument stream is the same condition.
    expect(translated('INVALID_TOOL_ARGUMENTS', '工具 shell 的参数不是合法 JSON').code)
      .toBe('INVALID_TOOL_ARGUMENTS')
    expect(translated('INVALID_TOOL_ARGUMENTS', '工具 shell 的参数不是合法 JSON（流可能被截断）').code)
      .toBe('INVALID_TOOL_ARGUMENTS')
    // Any other rejected request stays terminal.
    expect(translated('INVALID_REQUEST', 'tools must be an array').code).toBe('INVALID_REQUEST')
  })

  it('classifies an in-band failure by its message', () => {
    expect(translated('INVALID_REQUEST', 'rate_limit_error').code).toBe('RATE_LIMIT')
    expect(translated('INVALID_REQUEST', 'authentication failed').code).toBe('AUTH')
    expect(translated('INVALID_REQUEST', 'invalid_request_error').code).toBe('INVALID_REQUEST')
  })

  it('reports an unknown throw as unknown', () => {
    expect(translateFailure(new Error('weird'), 'gateway')).toMatchObject({ code: 'UNKNOWN' })
  })
})

describe('pass-through and cancellation', () => {
  it('leaves a harness failure untouched', () => {
    const own = new LlmError('llm-service-lite: no credential', 'MISSING_CREDENTIAL')
    expect(translateFailure(own, 'gateway')).toBe(own)
  })

  it("reports the caller's own abort as itself", () => {
    expect(translateFailure(new Error('aborted'), 'gateway', true).code).toBe('ABORTED')
  })

  it('names the route when the library did not', () => {
    expect(String(translated('TRANSPORT', 'socket closed').message)).toContain('gateway')
  })
})
