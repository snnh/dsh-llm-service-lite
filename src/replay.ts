/**
 * Adapter-private reasoning replay metadata.
 *
 * A durable assistant message stores reasoning as text, but two protocols need
 * more than text to continue a turn: Anthropic refuses a thinking block whose
 * signature is gone, and the Responses protocol replays its own reasoning item.
 * The harness reserves exactly one place for that — the `replayState` an adapter
 * attaches to its terminal `finish` chunk, which comes back on the assistant
 * message's source — so this module defines what this adapter puts there.
 *
 * The envelope holds one entry per emitted block, in first-seen stream order,
 * which is the same order the harness assembler gives the assembled blocks. An
 * entry for a non-reasoning block is `null`; reasoning entries carry the
 * library's thinking value, so a replay is byte-identical to what the endpoint
 * issued.
 *
 * @module dsh-llm-service-lite/replay
 */

import type { ReplayEnvelope } from '@deepseek-ai/dsh-llm'
import type { Thinking, ThinkingBlock } from '@snnh/llm-api'

/** Discriminator of this adapter's replay metadata. */
export const REPLAY_KIND = 'llm-service-lite-reasoning'

/** Schema version of this adapter's replay metadata. */
export const REPLAY_VERSION = 1

/** One reasoning block's replay facts. */
export interface ReasoningReplay {
  /** The library's thinking value for the block, verbatim. */
  readonly thinking: Thinking
}

/** One entry of the per-block list; `null` marks a block with nothing to replay. */
export type ReplayEntry = ReasoningReplay | null

/** The response-level half this adapter writes. */
export interface ReplayResponse {
  readonly kind: typeof REPLAY_KIND
  readonly version: typeof REPLAY_VERSION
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

/** Whether one unknown value is this adapter's response half. */
function isReplayResponse(value: unknown): value is ReplayResponse {
  if (value === null || typeof value !== 'object') return false
  const candidate = value as { kind?: unknown; version?: unknown }
  return candidate.kind === REPLAY_KIND && candidate.version === REPLAY_VERSION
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
  return envelope.blocks.map((entry): ReplayEntry => {
    if (entry === null || typeof entry !== 'object') return null
    const thinking = (entry as { thinking?: unknown }).thinking
    if (thinking === null || typeof thinking !== 'object') return null
    return { thinking: thinking as Thinking }
  })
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
