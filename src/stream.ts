/**
 * The library's unified event stream, carried onto the harness chunk protocol.
 *
 * The library reports deltas without block structure — text, thinking, and tool
 * arguments arrive as deltas, and each stream ends with whole-value events —
 * while the harness consumes explicitly opened, closed, and indexed blocks. This
 * module owns that reconstruction and nothing else: it never inspects a provider
 * payload, never decides what a wire is, and never retries.
 *
 * Three of its decisions are worth stating:
 *
 * - **Block order.** An index is allocated the first time a block produces
 *   output, which is the order the harness assembler preserves, so a stream that
 *   reports its whole text after its tool calls still assembles text first.
 * - **Token accounting.** The harness counts disjoint tokens (uncached input
 *   beside cached input); the chat-completions and Responses wires fold cache
 *   hits into their prompt total while the Messages wire reports it separately,
 *   so the subtraction happens only where the wire's own total includes it.
 * - **Replay metadata.** Each reasoning block's provider value is kept as
 *   adapter-private metadata on the terminal `finish`, which is the only place
 *   the harness hands back to the request path; so are the thought signatures
 *   Gemini binds to an answer and to a tool call, and the call id it reuses.
 *
 * @module dsh-llm-service-lite/stream
 */

import { LlmError, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { FinishReason, StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import type { LLMEvent, StopReason, Thinking, Usage } from '@snnh/llm-api'
import { failureOf } from './failure.ts'
import { replayEnvelope, type ReplayEntry } from './replay.ts'
import type { ServedInterfaceType } from './config.ts'

/** What the translation needs to know about the route it is translating for. */
export interface StreamContext {
  /** Route name, used in diagnostics. */
  readonly provider: string
  /** Protocol, which decides whether a prompt total already includes cache hits. */
  readonly interfaceType: ServedInterfaceType
}

/** One block currently streaming, and the index it owns. */
interface OpenBlock {
  readonly index: number
  /** Pieces in arrival order; joined once when the block closes. */
  readonly parts: string[]
}

/** One tool call assembled from deltas, and the index it owns. */
interface OpenToolCall {
  readonly index: number
  /** The provider's own call id, which the durable history must keep. */
  readonly id: string
  name: string
  /** Argument fragments in arrival order; joined once when the call closes. */
  readonly argumentParts: string[]
}

/** A failure that is a malformed provider report rather than a transport problem. */
function malformed(detail: string): LlmError {
  return new LlmError(`llm-service-lite: provider returned ${detail}`, 'MALFORMED_RESPONSE')
}

/**
 * Validate and translate one usage report.
 *
 * The harness contract counts tokens, so an unusable count is a malformed
 * report rather than a number to pass on to the session's accounting.
 *
 * @param usage - the library's usage report.
 * @param cacheInclusiveInput - whether the wire's `inputTokens` already includes cache reads.
 * @returns the harness's accounting.
 * @throws LlmError `MALFORMED_RESPONSE` when a counter is not a non-negative safe integer.
 */
export function tokenUsageOf(usage: Usage, cacheInclusiveInput: boolean): TokenUsage {
  const counters = [usage.inputTokens, usage.outputTokens, usage.cacheRead, usage.cacheWrite]
  if (counters.some(value => !Number.isSafeInteger(value) || value < 0)) {
    throw malformed('invalid token usage')
  }
  if (usage.cacheRead > usage.inputTokens && cacheInclusiveInput) {
    throw malformed('invalid cached token usage')
  }
  const cacheRead = usage.cacheRead
  const inputTokens = cacheInclusiveInput ? usage.inputTokens - cacheRead : usage.inputTokens
  return {
    inputTokens,
    outputTokens: usage.outputTokens,
    // The full-call total covers the whole prompt, cached tokens included: on
    // the wires whose prompt total already counts them it is that total, and on
    // a wire that reports them beside an uncached prompt it is the sum.
    totalTokens: inputTokens + cacheRead + usage.cacheWrite + usage.outputTokens,
    ...cacheRead === 0 ? {} : { cacheReadTokens: cacheRead },
    ...usage.cacheWrite === 0 ? {} : { cacheWriteTokens: usage.cacheWrite },
  }
}

/**
 * The harness finish reason one library stop reason becomes.
 * @param stopReason - the library's terminal reason.
 * @returns the harness reason.
 * @throws LlmError `TRANSPORT` when the library reported an incomplete stream.
 */
function finishReasonOf(stopReason: StopReason): FinishReason {
  switch (stopReason) {
    case 'end_turn': return { kind: 'stop' }
    case 'tool_use': return { kind: 'tool-calls' }
    case 'max_tokens': return { kind: 'max-tokens' }
    // A refusal is a complete answer the model declined to give, not a failure
    // to repeat: the turn ends and the refusal text stands.
    case 'refusal': return { kind: 'stop' }
    case 'error':
    default:
      // The library reports `error` for a stream that closed without a terminal
      // event, which is exactly the cut-off a recovery policy should retry.
      throw new LlmError(
        'llm-service-lite: the provider stream ended before a terminal event',
        'TRANSPORT',
      )
  }
}

/**
 * The replay half of one thinking event.
 * @param event - a library `thinking_end` event.
 * @returns the provider value to replay, verbatim.
 */
function thinkingOf(event: Extract<LLMEvent, { type: 'thinking_end' }>): Thinking {
  return {
    text: event.text,
    ...event.signature === undefined ? {} : { signature: event.signature },
    ...event.redacted === undefined ? {} : { redacted: event.redacted },
    ...event.encrypted === undefined ? {} : { encrypted: event.encrypted },
    ...event.block === undefined ? {} : { blocks: [event.block] },
    ...event.item === undefined ? {} : { item: event.item },
  }
}

/**
 * Translate one library event stream into harness chunks.
 *
 * @param events - the library's events, in arrival order.
 * @param context - the route being translated for.
 * @returns the chunk stream, ending with exactly one terminal `finish`.
 * @throws LlmError when the stream carries a failure, ends without a terminal
 *   event, or returns no content at all.
 */
export async function* translateStream(
  events: AsyncIterable<LLMEvent>,
  context: StreamContext,
): AsyncGenerator<StreamChunk> {
  const entries: ReplayEntry[] = []
  let nextIndex = 0
  let text: OpenBlock | undefined
  let reasoning: OpenBlock | undefined
  const tools = new Map<string, OpenToolCall>()
  let usage: TokenUsage | undefined
  let finish: FinishReason | undefined
  let stopReason: StopReason | undefined
  let sawOutput = false

  const openBlock = (): OpenBlock => {
    const block: OpenBlock = { index: nextIndex, parts: [] }
    nextIndex += 1
    entries.push(null)
    return block
  }

  /**
   * Parse one stop reason at the end of the translation, where every block is
   * already closed; keeping it here means a failed stream surfaces its failure
   * instead of a finish.
   */
  for await (const event of events) {
    switch (event.type) {
      case 'text_delta': {
        if (event.text.length === 0) break
        sawOutput = true
        if (text === undefined) {
          text = openBlock()
          yield { type: 'block-start', index: text.index, blockType: 'text' }
        }
        text.parts.push(event.text)
        yield { type: 'text-delta', index: text.index, text: event.text }
        break
      }
      case 'text_end': {
        if (text === undefined) {
          if (event.text.length === 0) break
          text = openBlock()
          text.parts.push(event.text)
          yield { type: 'block-start', index: text.index, blockType: 'text' }
        }
        sawOutput = true
        yield { type: 'block-end', index: text.index, block: { type: 'text', text: text.parts.join('') } }
        // Gemini signs the answer it produced; the harness's text block has no
        // slot for that signature, so it is kept beside the block — same
        // position — and sent back as the text part's own signature.
        if (event.signature !== undefined && event.signature.length > 0) {
          entries[text.index] = { kind: 'text', signature: event.signature }
        }
        text = undefined
        break
      }
      case 'thinking_delta': {
        if (event.text.length === 0) break
        sawOutput = true
        if (reasoning === undefined) {
          reasoning = openBlock()
          yield { type: 'block-start', index: reasoning.index, blockType: 'reasoning' }
        }
        reasoning.parts.push(event.text)
        yield { type: 'reasoning-delta', index: reasoning.index, text: event.text }
        break
      }
      case 'thinking_end': {
        if (reasoning === undefined) {
          if (event.text.length === 0 && event.redacted === undefined) break
          reasoning = openBlock()
          reasoning.parts.push(event.text)
          yield { type: 'block-start', index: reasoning.index, blockType: 'reasoning' }
        }
        sawOutput = true
        const thinking = reasoning.parts.join('')
        yield {
          type: 'block-end',
          index: reasoning.index,
          block: { type: 'reasoning', text: thinking.length === 0 ? event.text : thinking },
        }
        entries[reasoning.index] = { kind: 'reasoning', thinking: thinkingOf(event) }
        reasoning = undefined
        break
      }
      case 'tool_call_delta': {
        sawOutput = true
        let call = tools.get(event.id)
        if (call === undefined) {
          call = { index: nextIndex, id: event.id, name: event.name ?? '', argumentParts: [] }
          nextIndex += 1
          entries.push(null)
          tools.set(event.id, call)
          yield { type: 'block-start', index: call.index, blockType: 'tool-call' }
        }
        if (event.name !== undefined && event.name.length > 0) call.name = event.name
        call.argumentParts.push(event.argumentsDelta)
        yield {
          type: 'tool-call-delta',
          index: call.index,
          id: ToolCallId(event.id),
          ...call.name.length === 0 ? {} : { name: call.name },
          argumentsDelta: event.argumentsDelta,
        }
        break
      }
      case 'tool_call': {
        sawOutput = true
        let call = tools.get(event.id)
        if (call === undefined) {
          call = { index: nextIndex, id: event.id, name: event.name, argumentParts: [] }
          nextIndex += 1
          entries.push(null)
          tools.set(event.id, call)
          yield { type: 'block-start', index: call.index, blockType: 'tool-call' }
        }
        tools.delete(event.id)
        // The whole-value event wins: its input is the parsed argument object,
        // so a call whose fragments were partial still closes on valid JSON.
        yield {
          type: 'block-end',
          index: call.index,
          block: {
            type: 'tool-call',
            id: ToolCallId(event.id),
            name: event.name.length === 0 ? call.name : event.name,
            arguments: JSON.stringify(event.input),
          },
        }
        // The call's signature and the provider's own call id travel beside the
        // block: the harness's tool-call block carries neither, and Gemini needs
        // both back on the turn that answers the call.
        if ((event.signature !== undefined && event.signature.length > 0)
          || (event.providerId !== undefined && event.providerId.length > 0)) {
          entries[call.index] = {
            kind: 'tool-call',
            ...event.signature === undefined || event.signature.length === 0 ? {} : { signature: event.signature },
            ...event.providerId === undefined || event.providerId.length === 0 ? {} : { providerId: event.providerId },
          }
        }
        break
      }
      case 'usage': {
        usage = tokenUsageOf(event, context.interfaceType !== 'anthropic-messages')
        break
      }
      case 'done': {
        // Recorded rather than judged here: the stop reason is read after every
        // open block is closed, so a failed stream still closes what it
        // streamed before it surfaces its failure.
        stopReason = event.stopReason
        break
      }
      case 'error': {
        throw failureOf(event.error, context.provider)
      }
      // Server-side tool activity has no harness block: the harness declares no
      // block type for a provider-run tool, and inventing one would put content
      // into a session that no consumer can render.
      case 'server_tool':
      case 'web_search_call':
        break
      default:
        break
    }
  }

  // A block the stream never closed is closed here: the endpoint delivered its
  // content, and leaving the block open would lose it at assembly.
  if (text !== undefined) {
    yield { type: 'block-end', index: text.index, block: { type: 'text', text: text.parts.join('') } }
    text = undefined
  }
  if (reasoning !== undefined) {
    yield {
      type: 'block-end',
      index: reasoning.index,
      block: { type: 'reasoning', text: reasoning.parts.join('') },
    }
    reasoning = undefined
  }
  for (const call of [...tools.values()].sort((left, right) => left.index - right.index)) {
    const argumentsText = call.argumentParts.join('')
    yield {
      type: 'block-end',
      index: call.index,
      block: {
        type: 'tool-call',
        id: ToolCallId(call.id),
        name: call.name,
        arguments: argumentsText.trim().length === 0 ? '{}' : argumentsText,
      },
    }
  }
  tools.clear()

  if (stopReason !== undefined) finish = finishReasonOf(stopReason)
  if (finish === undefined) {
    throw new LlmError(
      'llm-service-lite: the provider stream ended before a terminal event',
      'TRANSPORT',
    )
  }
  if (!sawOutput) {
    // A clean terminal reason over no content is the degenerate completion the
    // harness names EMPTY_RESPONSE; a cut-off stream never reaches this branch
    // because its terminal reason is `error`.
    throw new LlmError(
      `llm-service-lite: provider "${context.provider}" returned a response with no content`,
      'EMPTY_RESPONSE',
    )
  }
  // A report the endpoint never made arrives as zeros; the harness's estimator
  // is a better answer than a genuine-looking count of nothing.
  if (usage !== undefined
    && (usage.inputTokens > 0 || usage.outputTokens > 0
      || usage.cacheReadTokens !== undefined || usage.cacheWriteTokens !== undefined)) {
    yield { type: 'usage', usage }
  }
  yield { type: 'finish', reason: finish, replayState: replayEnvelope(entries) }
}
