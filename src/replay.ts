/**
 * Adapter-private replay metadata.
 *
 * A durable assistant message stores text and reasoning as plain text, but a
 * provider can require more than text to continue a turn: Anthropic refuses a
 * thinking block whose signature is gone, the Responses protocol replays its
 * own reasoning item, and Gemini binds a *thought signature* to an answer or a
 * tool call that must come back verbatim on the next request. The harness
 * reserves exactly one place for that — the `replayState` an adapter attaches to
 * its terminal `finish` chunk, which comes back on the assistant message's
 * source — so this module defines what this adapter puts there.
 *
 * The envelope holds one entry per emitted block, in first-seen stream order,
 * which is the same order the harness assembler gives the assembled blocks. An
 * entry is `null` when the block has nothing to replay, and otherwise states
 * what its block type can carry:
 *
 * - `reasoning` holds the library's thinking value verbatim, so a replay is
 *   byte-identical to what the endpoint issued;
 * - `text` holds a Gemini thought signature for one answer; and
 * - `tool-call` holds the signature and provider-issued call id Gemini reuses
 *   on the response that pairs with the call.
 *
 * Version 1 wrote bare `{ thinking }` entries; a stored turn from that version
 * still replays, because a reader that finds no `kind` reads the entry the only
 * way v1 could have meant it.
 *
 * @module dsh-llm-service-lite/replay
 */

import type { ReplayEnvelope } from '@deepseek-ai/dsh-llm'
import type { Thinking, ThinkingBlock } from '@snnh/llm-api'

/**
 * Discriminator of this adapter's replay metadata.
 *
 * The name is historical: it was written when the envelope carried reasoning
 * alone, and it is the one field every stored turn already holds, so it stays
 * even though version 2 also carries answer and tool-call signatures.
 */
export const REPLAY_KIND = 'llm-service-lite-reasoning'

/** Schema version of this adapter's replay metadata. */
export const REPLAY_VERSION = 2

/** One reasoning block's replay facts. */
export interface ReasoningReplay {
  /** Discriminator. */
  readonly kind: 'reasoning'
  /** The library's thinking value for the block, verbatim. */
  readonly thinking: Thinking
}

/** One answer block's replay facts: the thought signature Gemini issued with it. */
export interface TextReplay {
  /** Discriminator. */
  readonly kind: 'text'
  /** Provider-opaque signature to send back on this text part. */
  readonly signature: string
}

/** One tool call's replay facts. */
export interface ToolCallReplay {
  /** Discriminator. */
  readonly kind: 'tool-call'
  /** Provider-opaque signature to send back beside the call. */
  readonly signature?: string
  /** Provider-issued call id the paired result must reuse, when the wire has one. */
  readonly providerId?: string
}

/** One entry of the per-block list; `null` marks a block with nothing to replay. */
export type ReplayEntry = ReasoningReplay | TextReplay | ToolCallReplay | null

/** The response-level half this adapter writes. */
export interface ReplayResponse {
  readonly kind: typeof REPLAY_KIND
  /** Schema version this envelope was written with; `2` since thought signatures. */
  readonly version: typeof REPLAY_VERSION | 1
}

/**
 * Build the terminal chunk's replay metadata.
 * @param entries - one entry per emitted block, in block order.
 * @returns the envelope to attach to the `finish` chunk.
 */
export function replayEnvelope(entries: readonly ReplayEntry[]): ReplayEnvelope {
  const response: ReplayResponse = { kind: REPLAY_KIND, version: REPLAY_VERSION }
  return { response, blocks: entries }
}

/** Whether one unknown value is this adapter's response half, of either schema. */
function isReplayResponse(value: unknown): value is ReplayResponse {
  if (value === null || typeof value !== 'object') return false
  const candidate = value as { kind?: unknown; version?: unknown }
  return candidate.kind === REPLAY_KIND && (candidate.version === REPLAY_VERSION || candidate.version === 1)
}

/**
 * Read one stored entry under the schema its envelope was written with.
 *
 * A version-1 entry is a bare `{ thinking }`, which is the only shape that
 * version wrote; a version-2 entry states its own kind, and an entry whose kind
 * this version does not know reads as nothing to replay rather than as an
 * error — a newer adapter may have written it.
 *
 * @param entry - one block's stored metadata.
 * @param version - schema version of the envelope it came from.
 * @returns the entry, or null when there is nothing to replay.
 */
function entryOf(entry: unknown, version: number): ReplayEntry {
  if (entry === null || typeof entry !== 'object') return null
  const stored = entry as { kind?: unknown; thinking?: unknown; signature?: unknown; providerId?: unknown }
  if (version === 1) {
    const thinking = stored.thinking
    if (thinking === null || typeof thinking !== 'object') return null
    return { kind: 'reasoning', thinking: thinking as Thinking }
  }
  switch (stored.kind) {
    case 'reasoning': {
      if (stored.thinking === null || typeof stored.thinking !== 'object') return null
      return { kind: 'reasoning', thinking: stored.thinking as Thinking }
    }
    case 'text':
      return typeof stored.signature === 'string' && stored.signature.length > 0
        ? { kind: 'text', signature: stored.signature }
        : null
    case 'tool-call': {
      const signature = typeof stored.signature === 'string' && stored.signature.length > 0 ? stored.signature : undefined
      const providerId = typeof stored.providerId === 'string' && stored.providerId.length > 0 ? stored.providerId : undefined
      if (signature === undefined && providerId === undefined) return null
      return {
        kind: 'tool-call',
        ...signature === undefined ? {} : { signature },
        ...providerId === undefined ? {} : { providerId },
      }
    }
    default:
      return null
  }
}

/**
 * Read the per-block replay entries of one assistant message.
 *
 * Anything this adapter did not write — another adapter's envelope, an older
 * schema, a value that is not an envelope at all — reads as "nothing to
 * replay", which degrades to the text-only behaviour instead of failing a turn
 * whose history predates this version.
 *
 * @param state - the assistant message source's `replayState`.
 * @returns entries by assembled block position, or undefined when unusable.
 */
export function replayEntriesOf(state: unknown): readonly ReplayEntry[] | undefined {
  if (state === null || typeof state !== 'object') return undefined
  const envelope = state as { response?: unknown; blocks?: unknown }
  if (!isReplayResponse(envelope.response)) return undefined
  if (!Array.isArray(envelope.blocks)) return undefined
  const version = envelope.response.version
  return envelope.blocks.map(entry => entryOf(entry, version))
}

/**
 * Combine the replayed reasoning of several blocks into the single value the
 * library's assistant message carries.
 *
 * The durable text always wins over the replayed text: the assembled content is
 * what the session shows and what compaction rewrites, while the replay half
 * contributes only what text cannot carry — signatures, redacted blocks, and
 * the provider's own reasoning item.
 *
 * @param texts - reasoning text of the message's reasoning blocks, in order.
 * @param entries - the replay facts of those same blocks, in order.
 * @returns the library's thinking value, or undefined when nothing may be replayed.
 */
export function combineReasoning(texts: readonly string[], entries: readonly Thinking[]): Thinking | undefined {
  if (entries.length === 0) return undefined
  const blocks: ThinkingBlock[] = []
  for (const [index, entry] of entries.entries()) {
    const text = texts[index] ?? entry.text
    if (entry.blocks !== undefined && entry.blocks.length > 0) {
      blocks.push(...entry.blocks)
      continue
    }
    if (entry.redacted !== undefined) {
      blocks.push({ type: 'redacted_thinking', data: entry.redacted })
      continue
    }
    blocks.push({
      type: 'thinking',
      text,
      ...entry.signature === undefined ? {} : { signature: entry.signature },
    })
  }
  const last = entries[entries.length - 1] as Thinking
  return {
    text: texts.join('\n'),
    ...limitBlocks(blocks) ? { blocks } : {},
    ...last.signature === undefined ? {} : { signature: last.signature },
    ...last.redacted === undefined ? {} : { redacted: last.redacted },
    ...last.encrypted === undefined ? {} : { encrypted: last.encrypted },
    ...last.item === undefined ? {} : { item: last.item },
  }
}

/**
 * Whether a replayed block list is worth carrying beside the plain text.
 * A single unsigned thinking block restates the text and nothing more.
 * @param blocks - the blocks assembled from replay entries.
 * @returns true when at least one block carries more than its text.
 */
function limitBlocks(blocks: readonly ThinkingBlock[]): boolean {
  return blocks.some(block => block.type === 'redacted_thinking'
    || (block.signature !== undefined && block.signature.length > 0))
}
