/**
 * Durable history to `@snnh/llm-api` request vocabulary.
 *
 * The library speaks one unified message model for every wire, so this module
 * carries the harness's durable blocks into it and nothing else: no provider
 * spelling, no request body, no field the endpoint owns. What it does own is
 * the repair a durable log needs before any provider reads it —
 *
 * - a call whose result never landed is answered with the placeholder the
 *   endpoint requires, and a result whose call is gone is dropped;
 * - a call id repeated inside one turn collapses to its first occurrence, and
 *   an id a later turn reuses gets a distinct outgoing id so every wire keeps
 *   both calls; and
 * - reasoning is replayed only for the provider that produced it, with the
 *   signature that provider issued.
 *
 * Three further projections are the harness's own: a leading `system` message
 * becomes the request's system prompt (the slot every wire hoists it into), a
 * mid-history `system` or `developer` message keeps its position as a system
 * turn so a changed instruction follows the cached prefix, and tool changes
 * travel as the library's `toolChanges` reference list.
 *
 * @module dsh-llm-service-lite/request
 */

import { LlmError } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions, ImageBlock, RequestMessage } from '@deepseek-ai/dsh-llm'
import type { RequestImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { ContentPart, Message, NormalizedChatRequest, Thinking, ToolDef } from '@snnh/llm-api'
import { offloadedImageText } from './images.ts'
import { combineReasoning, replayEntriesOf, type ReplayEntry } from './replay.ts'
import { reasoningLevelFor, reasoningLevelOf } from './models.ts'
import type { ResolvedOwcModel, ResolvedOwcProviderProfile } from './profiles.ts'

/**
 * What one unanswered call is answered with, so a history cut off by an
 * interrupted turn still pairs every call with a result.
 */
export const MISSING_RESULT_TEXT = 'Tool result missing: this call did not complete.'

/**
 * What one assistant turn states when nothing else survives translation — a
 * turn whose reasoning lost its signature and whose calls were all declared by
 * an earlier turn.
 *
 * The Messages protocol refuses an empty turn and reads the history as
 * alternating roles, so such a turn has to be said to exist; the marker states
 * the omission rather than inventing a sentence for the model. The two
 * OpenAI wires take an empty turn, so they drop it instead.
 */
export const TRIMMED_TURN_TEXT = '[context trimmed]'

/** The text one message contributes, in block order. */
function textOf(message: { readonly content: readonly ContentBlock[] }): string {
  return message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
}

/** The reasoning text one message contributes, in block order. */
function reasoningTextOf(message: { readonly content: readonly ContentBlock[] }): string {
  return message.content.flatMap(block => block.type === 'reasoning' ? [block.text] : []).join('\n')
}

/**
 * The content of one request turn: a plain string when it carries text only,
 * because a parts array of one text part buys nothing and some gateways reject
 * the array outright.
 *
 * @param blocks - the turn's blocks.
 * @param versions - prepared request images, keyed by durable attachment id.
 * @param encoded - base64 payloads already encoded in this request, by attachment id.
 * @returns the library's content value, or undefined when nothing survives.
 * @throws LlmError `INVALID_CONFIG` when a retained occurrence has no prepared version.
 */
function contentOf(
  blocks: readonly ContentBlock[],
  versions: ReadonlyMap<string, RequestImageAttachment>,
  encoded: Map<string, string>,
): string | ContentPart[] | undefined {
  const parts: ContentPart[] = []
  for (const block of blocks) {
    if (block.type === 'text') {
      if (block.text.length > 0) parts.push({ type: 'text', text: block.text })
      continue
    }
    if (block.type !== 'image') continue
    parts.push(imagePartOf(block, versions, encoded))
  }
  if (parts.length === 0) return undefined
  return parts.every(part => part.type === 'text')
    ? parts.map(part => part.type === 'text' ? part.text : '').join('')
    : parts
}

/**
 * One image occurrence as the library carries it: bytes and their media type,
 * or the placeholder an offloaded occurrence states instead.
 *
 * The base64 payload is encoded once per attachment per request and reused by
 * every later occurrence of the same image.
 *
 * @param block - the occurrence.
 * @param versions - prepared request images, keyed by durable attachment id.
 * @param encoded - base64 payloads already encoded in this request, by attachment id.
 * @returns the content part.
 * @throws LlmError `INVALID_CONFIG` when a retained occurrence has no prepared version.
 */
function imagePartOf(
  block: ImageBlock,
  versions: ReadonlyMap<string, RequestImageAttachment>,
  encoded: Map<string, string>,
): ContentPart {
  if (block.offloaded === true) return { type: 'text', text: offloadedImageText(block) }
  const id = block.attachment.attachmentId
  const version = versions.get(id)
  if (version === undefined) {
    throw new LlmError(
      'llm-service-lite: a retained image occurrence reached the request without a prepared version',
      'INVALID_CONFIG',
    )
  }
  let data = encoded.get(id)
  if (data === undefined) {
    data = Buffer.from(version.data).toString('base64')
    encoded.set(id, data)
  }
  return { type: 'image', data, mediaType: version.mediaType }
}

/** One tool result, as the pairing repair reads it. */
interface ToolResult {
  readonly content: string | ContentPart[]
  readonly isError: boolean
}

/**
 * Pair every tool result with the turn whose call it answers.
 *
 * A result belongs to the nearest preceding turn that asked for its call id
 * and has no result for it yet — the turn the durable log places it after. A
 * result with no such turn is an orphan and dropped, and a second result for a
 * call already answered is ignored. Call ids are collected per turn: a
 * repeated id inside one turn collapses to its first occurrence, while the
 * same id on a later turn is that turn's own call, because a provider that
 * numbers calls per response (Gemini's fallback ids) reuses `call_1` on every
 * turn.
 *
 * @param messages - complete request inputs.
 * @param versions - prepared request images, keyed by durable attachment id.
 * @param encoded - base64 payloads already encoded in this request, by attachment id.
 * @returns the results each assistant turn is answered with, by message index.
 */
function turnsOf(
  messages: readonly RequestMessage[],
  versions: ReadonlyMap<string, RequestImageAttachment>,
  encoded: Map<string, string>,
): ReadonlyMap<number, ReadonlyMap<string, ToolResult>> {
  const turns = new Map<number, Map<string, ToolResult>>()
  const askedBy = new Map<string, { readonly results: Map<string, ToolResult> }[]>()
  for (const [index, message] of messages.entries()) {
    if (message.role === 'assistant') {
      const ids = new Set<string>()
      for (const block of message.content) {
        if (block.type === 'tool-call') ids.add(String(block.id))
      }
      if (ids.size === 0) continue
      const turn = { results: new Map<string, ToolResult>() }
      turns.set(index, turn.results)
      for (const id of ids) {
        const asked = askedBy.get(id)
        if (asked === undefined) askedBy.set(id, [turn])
        else asked.push(turn)
      }
      continue
    }
    if (message.role !== 'tool') continue
    const id = String(message.toolCallId)
    const asked = askedBy.get(id)
    if (asked === undefined) continue
    for (let position = asked.length - 1; position >= 0; position -= 1) {
      const turn = asked[position]!
      if (turn.results.has(id)) continue
      const content = contentOf(message.content, versions, encoded)
      turn.results.set(id, {
        content: content ?? '',
        isError: message.isError === true,
      })
      break
    }
  }
  return turns
}

/**
 * One outgoing call id no earlier turn in this request used.
 *
 * The wires read a reused call id as the same call — the Messages wire drops
 * every occurrence after the first together with its result — so a call a
 * later turn shares with an earlier one is given a suffixed id for this
 * request alone. The durable block and the replay metadata keep the id the
 * provider issued.
 *
 * @param id - the durable call id.
 * @param used - outgoing ids already handed out; the chosen one is added.
 * @returns the outgoing id.
 */
function outgoingCallId(id: string, used: Set<string>): string {
  if (!used.has(id)) {
    used.add(id)
    return id
  }
  let suffix = 2
  while (used.has(`${id}_${suffix}`)) suffix += 1
  const unique = `${id}_${suffix}`
  used.add(unique)
  return unique
}

/**
 * The system message one durable turn states, when it states one this plugin
 * carries: its prompt text and, for a route that declared mid-history tool
 * updates, the references that activate or deactivate a declared tool.
 *
 * @param message - a `system` or `developer` turn.
 * @returns the library's system message, or undefined when the turn carries nothing.
 * @throws LlmError `UNSUPPORTED_CONTENT` when the turn carries a block a system role cannot.
 */
function systemMessageOf(message: { readonly role: string; readonly content: readonly ContentBlock[] }): Message | undefined {
  const text = textOf(message)
  const add: string[] = []
  const remove: string[] = []
  for (const block of message.content) {
    if (block.type === 'tool-addition') add.push(block.toolName)
    else if (block.type === 'tool-removal') remove.push(block.toolName)
    else if (block.type !== 'text' && block.type !== 'reasoning') {
      throw new LlmError(
        `llm-service-lite: a ${message.role} message carries a ${block.type} block,`
        + ' which a system role cannot carry',
        'UNSUPPORTED_CONTENT',
      )
    }
  }
  if (text.length === 0 && add.length === 0 && remove.length === 0) return undefined
  return {
    role: 'system',
    ...text.length === 0 ? {} : { content: text },
    ...add.length === 0 && remove.length === 0 ? {} : { toolChanges: { add, remove } },
  }
}

/**
 * The reasoning one assistant turn replays, when it may be replayed at all.
 *
 * A turn from another provider keeps its text in the history but sends no
 * reasoning: the signature it carries is bound to the provider that issued it,
 * and a foreign signature is refused rather than ignored. An Anthropic turn is
 * additionally refused when nothing signed survives, because that protocol
 * rejects a thinking block without its signature.
 *
 * @param message - the assistant turn.
 * @param profile - the route the request is sent on.
 * @param model - the route's declared facts for this model.
 * @param replayed - replay entries by block position, when the turn has any.
 * @returns the library's reasoning value, or undefined to send none.
 */
function reasoningOf(
  message: Extract<RequestMessage, { role: 'assistant' }>,
  profile: ResolvedOwcProviderProfile,
  model: ResolvedOwcModel,
  replayed: readonly ReplayEntry[] | undefined,
): Thinking | undefined {
  if (message.source.provider !== profile.provider) return undefined
  const texts: string[] = []
  const signedTexts: string[] = []
  const entries: Thinking[] = []
  for (const [position, block] of message.content.entries()) {
    if (block.type !== 'reasoning') continue
    texts.push(block.text)
    const entry = replayed?.[position]
    // Each replayed block is paired with the words it signed, by block
    // position. Filtering the texts and the entries through the same test is
    // what keeps a signature beside its own text: a block with nothing to
    // replay contributes no entry, so it cannot shift every later pairing.
    if (entry?.kind !== 'reasoning') continue
    signedTexts.push(block.text)
    entries.push(entry.thinking)
  }
  if (texts.length === 0) return undefined
  const combined = combineReasoning(signedTexts, entries)
  if (combined !== undefined) {
    // A block with nothing to replay still travelled as text, so the combined
    // value states the turn's whole reasoning; only the blocks that carry a
    // signature are offered for replay.
    const value = signedTexts.length === texts.length ? combined : { ...combined, text: texts.join('\n') }
    // A protocol that replays signed reasoning refuses a bare text block, so an
    // Anthropic turn whose signatures are all gone sends no reasoning at all
    // rather than a request the endpoint rejects.
    if (profile.interfaceType !== 'anthropic-messages') return value
    const signed = value.blocks?.some(block => block.type === 'redacted_thinking'
      || (block.type === 'thinking' && block.signature !== undefined && block.signature.length > 0)) === true
    return signed ? value : undefined
  }
  return model.replayReasoning && profile.interfaceType !== 'anthropic-messages'
    ? { text: reasoningTextOf(message) }
    : undefined
}

/**
 * The content of one assistant turn, carrying the signatures a wire asked to
 * see again.
 *
 * Text joins into one string — a parts array of plain text buys nothing — until
 * a replayed signature appears, at which point every text block travels as its
 * own part, in block order, so each signature stays with the words it signed.
 * A block whose signature this adapter never stored is still carried as a part;
 * only the signed ones are marked.
 *
 * @param message - the assistant turn.
 * @param replayed - replay entries by block position, when the turn has any.
 * @returns the library's content value, or undefined when the turn has no text.
 */
function assistantTextOf(
  message: Extract<RequestMessage, { role: 'assistant' }>,
  replayed: readonly ReplayEntry[] | undefined,
): string | ContentPart[] | undefined {
  const parts: ContentPart[] = []
  let plain = ''
  let signed = false
  for (const [position, block] of message.content.entries()) {
    if (block.type !== 'text' || block.text.length === 0) continue
    const entry = replayed?.[position]
    const signature = entry?.kind === 'text' ? entry.signature : undefined
    if (signature !== undefined) signed = true
    parts.push({ type: 'text', text: block.text, ...signature === undefined ? {} : { signature } })
    plain += block.text
  }
  if (parts.length === 0) return undefined
  return signed ? parts : plain
}

/**
 * Translate the durable history into the library's message list.
 *
 * @param options - the assembled request.
 * @param profile - the route the request is sent on.
 * @param model - the route's declared facts for this model.
 * @param versions - prepared request images, keyed by durable attachment id.
 * @returns conversation messages in order, and the leading system prompt when the
 *   request's first turn carried it.
 */
export function toMessages(
  options: GenerateOptions,
  profile: ResolvedOwcProviderProfile,
  model: ResolvedOwcModel,
  versions: ReadonlyMap<string, RequestImageAttachment>,
): { system: string | undefined; messages: Message[] } {
  const encoded = new Map<string, string>()
  const turns = turnsOf(options.messages, versions, encoded)
  const usedIds = new Set<string>()
  const out: Message[] = []
  let system = options.system

  for (const [index, message] of options.messages.entries()) {
    switch (message.role) {
      case 'system': {
        if (index === 0) {
          // A loop-built request carries its system prompt as the leading
          // system turn; every wire hoists that one into its own slot.
          system = textOf(message)
          break
        }
        const stated = systemMessageOf(message)
        if (stated !== undefined) out.push(stated)
        break
      }
      case 'developer': {
        const stated = systemMessageOf(message)
        if (stated !== undefined) out.push(stated)
        break
      }
      case 'user': {
        const content = contentOf(message.content, versions, encoded)
        if (content !== undefined) out.push({ role: 'user', content })
        break
      }
      case 'assistant': {
        const replayed = replayEntriesOf(message.source.replayState)
        const text = assistantTextOf(message, replayed)
        const seen = new Set<string>()
        const calls = message.content.flatMap((block, position) => {
          if (block.type !== 'tool-call') return []
          const durable = String(block.id)
          if (seen.has(durable)) return []
          seen.add(durable)
          const entry = replayed?.[position]
          return [{
            block,
            durable,
            id: outgoingCallId(durable, usedIds),
            replay: entry?.kind === 'tool-call' ? entry : undefined,
          }]
        })
        const reasoning = reasoningOf(message, profile, model, replayed)
        if (text !== undefined || calls.length > 0 || reasoning !== undefined) {
          out.push({
            role: 'assistant',
            ...text === undefined ? {} : { content: text },
            ...calls.length === 0 ? {} : {
              toolCalls: calls.map(call => ({
                id: call.id,
                name: call.block.name,
                input: toolInputOf(call.block.arguments),
                ...call.replay?.signature === undefined ? {} : { signature: call.replay.signature },
                ...call.replay?.providerId === undefined ? {} : { providerId: call.replay.providerId },
              })),
            },
            ...reasoning === undefined ? {} : { reasoning },
          })
        } else if (profile.interfaceType === 'anthropic-messages') {
          out.push({ role: 'assistant', content: TRIMMED_TURN_TEXT })
        }
        const results = turns.get(index)
        for (const call of calls) {
          const result = results?.get(call.durable)
          out.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.block.name,
            content: result?.content ?? MISSING_RESULT_TEXT,
            ...result?.isError === true ? { isError: true } : {},
          })
        }
        break
      }
      // Results travel with the turn that requested them, above; a standalone
      // one is an orphan the endpoint would reject, so it is dropped.
      case 'tool': break
      default: break
    }
  }
  return { system: system === undefined || system.length === 0 ? undefined : system, messages: out }
}

/**
 * The argument object one durable call states.
 *
 * The durable block holds the raw JSON string the provider streamed, which is
 * usually complete but is empty for a call whose arguments never streamed.
 * An unparseable string becomes `{}` rather than a failed request: the call
 * still reaches the endpoint as a call, and a model tool that requires an
 * argument reports it.
 *
 * @param argumentsJson - raw JSON string.
 * @returns the parsed argument object.
 */
function toolInputOf(argumentsJson: string): Record<string, unknown> {
  if (argumentsJson.trim().length === 0) return {}
  try {
    const parsed: unknown = JSON.parse(argumentsJson)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch (_invalidJson) {
    return {}
  }
}

/**
 * Assemble the library request for one call.
 *
 * @param options - the assembled request.
 * @param profile - the route the request is sent on.
 * @param model - the route's declared facts for this model.
 * @param versions - prepared request images, keyed by durable attachment id.
 * @param signal - cancellation for the whole call.
 * @returns the library request.
 */
export function chatRequestOf(
  options: GenerateOptions,
  profile: ResolvedOwcProviderProfile,
  model: ResolvedOwcModel,
  versions: ReadonlyMap<string, RequestImageAttachment>,
  signal: AbortSignal,
): NormalizedChatRequest {
  const { system, messages } = toMessages(options, profile, model, versions)
  const level = reasoningLevelOf(model, reasoningLevelFor(model, options.reasoningEffort))
  const tools: ToolDef[] | undefined = model.tools && options.tools !== undefined && options.tools.length > 0
    ? options.tools.map(tool => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      ...tool.deferLoading === true ? { deferLoading: true } : {},
    }))
    : undefined
  const deferredTools = tools?.flatMap(tool => tool.deferLoading === true ? [tool.name] : [])
  return {
    model: model.id,
    provider: profile.provider,
    ...system === undefined ? {} : { system },
    messages,
    ...tools === undefined ? {} : { tools },
    ...deferredTools === undefined || deferredTools.length === 0 ? {} : { deferredTools },
    // A level that is an effort sends the effort; a level that is a thinking
    // mode sends the mode. Both are the library's own vocabulary, which the
    // route's declared `thinkingStyle` then spells for the endpoint.
    ...level.effort === undefined ? {} : { effort: level.effort },
    // `effort_only` says the endpoint has no switch: the effort level *is* the
    // instruction, and a thinking field beside it is what that style refuses.
    // A mode the caller picked still travels, so an endpoint that cannot obey
    // it answers with its own refusal instead of a request that quietly
    // dropped the choice.
    ...level.thinking === undefined || (level.effort !== undefined && model.thinkingStyle === 'effort_only')
      ? {}
      : { thinking: level.mode === 'disabled' ? 'disabled' as const : level.mode ?? 'enabled' as const },
    ...options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens },
    ...options.temperature === undefined ? {} : { temperature: options.temperature },
    ...options.stop === undefined || options.stop.length === 0 ? {} : { stop: [...options.stop] },
    signal,
  }
}
