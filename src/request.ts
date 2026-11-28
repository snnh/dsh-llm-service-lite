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
 * - a repeated call id collapses to its first occurrence; and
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
import type { ChatRequest, ContentPart, Message, Thinking, ToolDef } from '@snnh/llm-api'
import { offloadedImageText } from './images.ts'
import { combineReasoning, replayEntriesOf } from './replay.ts'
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
 * @returns the library's content value, or undefined when nothing survives.
 * @throws LlmError `INVALID_CONFIG` when a retained occurrence has no prepared version.
 */
function contentOf(
  blocks: readonly ContentBlock[],
  versions: ReadonlyMap<string, RequestImageAttachment>,
): string | ContentPart[] | undefined {
  const parts: ContentPart[] = []
  for (const block of blocks) {
    if (block.type === 'text') {
      if (block.text.length > 0) parts.push({ type: 'text', text: block.text })
      continue
    }
    if (block.type !== 'image') continue
    const part = imagePartOf(block, versions)
    if (part !== undefined) parts.push(part)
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
 * @param block - the occurrence.
 * @param versions - prepared request images, keyed by durable attachment id.
 * @returns the content part, or undefined when an offloaded occurrence was already re-stated.
 * @throws LlmError `INVALID_CONFIG` when a retained occurrence has no prepared version.
 */
function imagePartOf(
  block: ImageBlock,
  versions: ReadonlyMap<string, RequestImageAttachment>,
): ContentPart | undefined {
  if (block.offloaded === true) return { type: 'text', text: offloadedImageText(block) }
  const version = versions.get(block.attachment.attachmentId)
  if (version === undefined) {
    throw new LlmError(
      'llm-service-lite: a retained image occurrence reached the request without a prepared version',
      'INVALID_CONFIG',
    )
  }
  return {
    type: 'image',
    data: Buffer.from(version.data).toString('base64'),
    mediaType: version.mediaType,
  }
}

/** One tool result, as the pairing repair reads it. */
interface ToolResult {
  readonly content: string | ContentPart[]
  readonly isError: boolean
}

/**
 * The first result stated for each call id, and nothing else. A later result
 * for the same call is a shape a durable log can hold after a retried step, and
 * the endpoint reads one result per call.
 * @param messages - complete request inputs.
 * @param versions - prepared request images, keyed by durable attachment id.
 * @returns results by call id.
 */
function toolResultsOf(
  messages: readonly RequestMessage[],
  versions: ReadonlyMap<string, RequestImageAttachment>,
): ReadonlyMap<string, ToolResult> {
  const results = new Map<string, ToolResult>()
  for (const message of messages) {
    if (message.role !== 'tool') continue
    const id = String(message.toolCallId)
    if (results.has(id)) continue
    const content = contentOf(message.content, versions)
    results.set(id, {
      content: content ?? '',
      isError: message.isError === true,
    })
  }
  return results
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
 * @returns the library's reasoning value, or undefined to send none.
 */
function reasoningOf(
  message: Extract<RequestMessage, { role: 'assistant' }>,
  profile: ResolvedOwcProviderProfile,
  model: ResolvedOwcModel,
): Thinking | undefined {
  if (message.source.provider !== profile.provider) return undefined
  const texts: string[] = []
  const entries: Thinking[] = []
  const replayed = replayEntriesOf(message.source.replayState)
  for (const [position, block] of message.content.entries()) {
    if (block.type !== 'reasoning') continue
    texts.push(block.text)
    const entry = replayed?.[position]
    if (entry !== null && entry !== undefined) entries.push(entry.thinking)
  }
  if (texts.length === 0) return undefined
  const combined = combineReasoning(texts, entries)
  if (combined !== undefined) {
    // A protocol that replays signed reasoning refuses a bare text block, so an
    // Anthropic turn whose signatures are all gone sends no reasoning at all
    // rather than a request the endpoint rejects.
    if (profile.interfaceType !== 'anthropic-messages') return combined
    const signed = combined.blocks?.some(block => block.type === 'redacted_thinking'
      || (block.type === 'thinking' && block.signature !== undefined && block.signature.length > 0)) === true
    return signed ? combined : undefined
  }
  return model.replayReasoning && profile.interfaceType !== 'anthropic-messages'
    ? { text: reasoningTextOf(message) }
    : undefined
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
  const results = toolResultsOf(options.messages, versions)
  const declaredCalls = new Set<string>()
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
        const content = contentOf(message.content, versions)
        if (content !== undefined) out.push({ role: 'user', content })
        break
      }
      case 'assistant': {
        const text = textOf(message)
        const calls = message.content.flatMap((block) => {
          if (block.type !== 'tool-call') return []
          const id = String(block.id)
          if (declaredCalls.has(id)) return []
          declaredCalls.add(id)
          return [block]
        })
        const reasoning = reasoningOf(message, profile, model)
        if (text.length > 0 || calls.length > 0 || reasoning !== undefined) {
          out.push({
            role: 'assistant',
            ...text.length === 0 ? {} : { content: text },
            ...calls.length === 0 ? {} : {
              toolCalls: calls.map(block => ({
                id: String(block.id),
                name: block.name,
                input: toolInputOf(block.arguments),
              })),
            },
            ...reasoning === undefined ? {} : { reasoning },
          })
        } else if (profile.interfaceType === 'anthropic-messages') {
          out.push({ role: 'assistant', content: TRIMMED_TURN_TEXT })
        }
        for (const call of calls) {
          const id = String(call.id)
          const result = results.get(id)
          out.push({
            role: 'tool',
            toolCallId: id,
            name: call.name,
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
 * The sampling parameters the Messages wire has to be told about explicitly.
 *
 * `@snnh/llm-api` maps a request's sampling fields onto the two OpenAI wires,
 * while its Messages adapter carries none of them: a route that declares
 * sampling defaults, or a caller that states a temperature or a stop sequence,
 * would have every one of them dropped. They travel through the library's
 * extra-body channel instead, which is merged into the body last — the same
 * precedence this plugin's own Messages wire had, without a second request
 * builder beside the library's.
 *
 * @param profile - the route the request is sent on.
 * @param model - the route's declared facts for this model.
 * @param options - the assembled request.
 * @returns the extra body fields, or undefined when the route needs none.
 */
function samplingExtraOf(
  profile: ResolvedOwcProviderProfile,
  model: ResolvedOwcModel,
  options: GenerateOptions,
): Record<string, unknown> | undefined {
  if (profile.interfaceType !== 'anthropic-messages') return undefined
  // A caller's own value always wins; the model's declared default is written
  // only where the caller stated none.
  const temperature = options.temperature ?? model.defaults.temperature
  const extra: Record<string, unknown> = {
    ...temperature === undefined ? {} : { temperature },
    ...model.defaults.topP === undefined ? {} : { top_p: model.defaults.topP },
    ...model.defaults.topK === undefined ? {} : { top_k: model.defaults.topK },
    ...options.stop === undefined || options.stop.length === 0 ? {} : { stop_sequences: [...options.stop] },
  }
  return Object.keys(extra).length === 0 ? undefined : extra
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
): ChatRequest {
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
  const extra = samplingExtraOf(profile, model, options)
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
    ...level.thinking === undefined
      ? {}
      : { thinking: level.mode === 'disabled' ? 'disabled' as const : level.mode ?? 'enabled' as const },
    ...options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens },
    ...options.temperature === undefined ? {} : { temperature: options.temperature },
    ...options.stop === undefined || options.stop.length === 0 ? {} : { stop: [...options.stop] },
    ...extra === undefined ? {} : { extra },
    signal,
  }
}
