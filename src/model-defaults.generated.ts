/**
 * Family facts read from `@snnh/llm-api`'s own preset.
 *
 * GENERATED FILE — do not edit. `pnpm run generate:defaults` writes it, and CI
 * re-runs that generator with `--check`, so the committed table cannot drift
 * away from the library it cites.
 *
 * Only protocol-neutral facts are carried — the context and output capacity a
 * family documents, and the input modalities it accepts. The preset's `effort`,
 * `thinking`, `thinkingStyle`, and `reasoningContent` stay behind: it spells
 * them for the wire its provider speaks, the same model appears under several
 * wires, and its effort ladder names `none`, which this adapter's vocabulary
 * does not have. Those declarations belong to the hand-written table in
 * `model-defaults.ts`, which this one only answers for when it speaks for a
 * model at all.
 *
 * Source: @snnh/llm-api/presets/mainstream-2026-12.config.yaml
 * sha256: a9e6f25eb5135cd4c0c0b9de85aaea1f7e6c8b35238b0bc52f55af427569dc30
 * Checked: 2026-12-23 (the preset's own statement)
 */
import type { Modality } from './config.ts'

/** One family the library's preset declares, reduced to the facts this adapter carries. */
export interface LibraryFamilyDefault {
  /** Family slug, surfaceable in diagnostics when a default is applied. */
  readonly family: string
  /**
   * Model-id patterns, in the library's own spelling: a pattern that starts
   * with `^` or ends with `$` is a regular expression, and every other one is
   * a prefix.
   */
  readonly match: readonly string[]
  /** Context capacity the family documents, in tokens. */
  readonly contextWindow?: number
  /** Output capacity the family documents, in tokens. */
  readonly maxTokens?: number
  /** Input modalities the family documents. */
  readonly modalities?: readonly Modality[]
}

/** The preset this table was read from, for the note a configuration surface shows. */
export const LIBRARY_PRESET_SOURCE = '@snnh/llm-api/presets/mainstream-2026-12.config.yaml'

/** The date the preset says its own facts were checked against the vendors. */
export const LIBRARY_PRESET_CHECKED = '2026-12-23'

/** Every family the preset declares, in preset order. */
export const LIBRARY_FAMILY_DEFAULTS: readonly LibraryFamilyDefault[] = [
  { family: 'deepseek-v4', match: ['deepseek-v4'], contextWindow: 1000000, maxTokens: 384000, modalities: ['text'] },
  { family: 'deepseek-responses', match: ['deepseek-flash'], contextWindow: 1000000, maxTokens: 384000, modalities: ['text', 'image'] },
  { family: 'deepseek-anthropic', match: ['deepseek-flash-anthropic', 'deepseek-v4-pro-anthropic'], contextWindow: 1000000, maxTokens: 384000, modalities: ['text', 'image'] },
  { family: 'deepseek-reasoner', match: ['deepseek-reasoner'], contextWindow: 128000, maxTokens: 65536 },
  { family: 'qwen4', match: ['qwen4'], contextWindow: 1000000, maxTokens: 262144, modalities: ['text', 'image', 'video'] },
  { family: 'qwen3.8', match: ['qwen3.8', 'qwen-flash'], contextWindow: 1000000, maxTokens: 65536, modalities: ['text', 'image', 'video'] },
  { family: 'qwen3.7', match: ['qwen3.7'], contextWindow: 1000000, maxTokens: 65536, modalities: ['text', 'image'] },
  { family: 'qwen-coder', match: ['qwen3-coder'], contextWindow: 1000000, maxTokens: 65536 },
  { family: 'glm-5.4', match: ['glm-5.4'], contextWindow: 1000000, maxTokens: 128000, modalities: ['text', 'image', 'video'] },
  { family: 'glm-5.3', match: ['glm-5.3'], contextWindow: 1000000, maxTokens: 128000 },
  { family: 'glm-5.2', match: ['glm-5.2'], contextWindow: 1000000, maxTokens: 128000 },
  { family: 'glm-5', match: ['glm-5', 'glm-4'], contextWindow: 1000000, maxTokens: 128000 },
  { family: 'kimi-k3', match: ['kimi-k3'], contextWindow: 1000000, maxTokens: 1048576, modalities: ['text', 'image', 'video'] },
  { family: 'kimi-k2.7', match: ['kimi-k2.7'], contextWindow: 256000, maxTokens: 65536, modalities: ['text', 'image', 'video'] },
  { family: 'kimi-k2.6', match: ['kimi-k2.6'], contextWindow: 256000, maxTokens: 65536, modalities: ['text', 'image', 'video'] },
  { family: 'kimi-for-coding', match: ['kimi-for-coding'], contextWindow: 256000, maxTokens: 65536 },
  { family: 'minimax-m3.1', match: ['MiniMax-M3.1'], contextWindow: 1000000, maxTokens: 128000, modalities: ['text', 'image', 'video'] },
  { family: 'minimax-m3', match: ['MiniMax-M3'], contextWindow: 1000000, maxTokens: 128000, modalities: ['text', 'image', 'video'] },
  { family: 'minimax-m2', match: ['MiniMax-M2'], contextWindow: 256000, maxTokens: 65536, modalities: ['text', 'image'] },
  { family: 'minimax-m4', match: ['MiniMax-M4'], contextWindow: 1000000, maxTokens: 262144, modalities: ['text', 'image', 'video'] },
  { family: 'minimax-m4-openai', match: ['MiniMax-M4-openai'], contextWindow: 1000000, maxTokens: 262144, modalities: ['text', 'image', 'video'] },
  { family: 'minimax-m4-responses', match: ['MiniMax-M4-responses'], contextWindow: 1000000, maxTokens: 262144, modalities: ['text', 'image', 'video'] },
  { family: 'ernie-5.5', match: ['ernie-5.5-flash-preview', 'ernie-5.5'], contextWindow: 1000000, maxTokens: 1000000, modalities: ['text'] },
  { family: 'ernie-light-dt', match: ['ernie-light-dt'], contextWindow: 1000000, maxTokens: 131072, modalities: ['text'] },
  { family: 'ernie-4.5-vl', match: ['ernie-4.5'], contextWindow: 256000, maxTokens: 65536, modalities: ['text', 'image', 'video'] },
  { family: 'hunyuan', match: ['hy3', 'hy4', 'hunyuan'], contextWindow: 256000, maxTokens: 65536, modalities: ['text', 'image'] },
  { family: 'doubao', match: ['doubao-seed-2-1', 'doubao-seed-2-0-lite-260428', 'doubao-seed-2-0-mini-260428', 'doubao-seed-character', 'doubao-seed-evolving'], contextWindow: 256000, maxTokens: 65536, modalities: ['text', 'image', 'video'] },
  { family: 'stepfun', match: ['step-'], contextWindow: 256000, maxTokens: 65536 },
  { family: 'gpt-6.3', match: ['gpt-6.3'], contextWindow: 1050000, maxTokens: 128000, modalities: ['text', 'image'] },
  { family: 'gpt-6', match: ['gpt-6'], contextWindow: 1050000, maxTokens: 128000, modalities: ['text', 'image'] },
  { family: 'gpt-6.2', match: ['gpt-6.2'], contextWindow: 1050000, maxTokens: 128000, modalities: ['text', 'image'] },
  { family: 'gpt-5', match: ['^gpt-5\\.2(?:-pro)?$', '^gpt-5\\.4(?:-(?:mini|pro))?$', '^gpt-5\\.5(?:-pro)?$', '^gpt-5\\.6(?:-(?:luna|sol|terra))?$'], contextWindow: 400000, maxTokens: 128000, modalities: ['text', 'image'] },
  { family: 'claude-5', match: ['claude-opus-5', 'claude-sonnet-5', 'claude-haiku-5', 'claude-fable-5', 'claude-mythos-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5'], contextWindow: 1000000, maxTokens: 128000, modalities: ['text', 'image'] },
  { family: 'gemini-4', match: ['gemini-4'], contextWindow: 1048576, maxTokens: 65536, modalities: ['text', 'image', 'video'] },
  { family: 'gemini-3.8', match: ['gemini-3.8'], contextWindow: 1000000, maxTokens: 65536, modalities: ['text', 'image', 'video'] },
  { family: 'grok', match: ['grok-'], contextWindow: 500000, maxTokens: 65536, modalities: ['text', 'image'] },
  { family: 'mistral', match: ['mistral-', 'magistral-'], contextWindow: 1000000, maxTokens: 65536, modalities: ['text', 'image'] },
  { family: 'qwen-decision', match: ['decision-model'], contextWindow: 268288, maxTokens: 4096, modalities: ['text', 'image'] },
  { family: 'jev', match: ['jev-'], contextWindow: 64000, maxTokens: 4096, modalities: ['text', 'image'] },
  { family: 'perplexity-decider', match: ['pplx-decider', 'guardian-'], contextWindow: 256000, maxTokens: 4096, modalities: ['text', 'image'] },
  { family: 'microsoft-decision', match: ['microsoft-decision'], contextWindow: 32767, maxTokens: 4096, modalities: ['text', 'image'] },
  { family: 'clef', match: ['clef'], contextWindow: 65536, maxTokens: 4096, modalities: ['text', 'image'] },
  { family: 'openai-decisions', match: ['^gpt-6-luna-decisions$'], contextWindow: 1050000, maxTokens: 128000, modalities: ['text', 'image'] },
  { family: 'or-anthropic', match: ['anthropic/'], contextWindow: 1000000, maxTokens: 128000, modalities: ['text', 'image'] },
  { family: 'or-openai', match: ['openai/'], contextWindow: 400000, maxTokens: 128000, modalities: ['text', 'image'] },
  { family: 'or-google', match: ['google/'], contextWindow: 1048576, maxTokens: 65536, modalities: ['text', 'image', 'video'] },
  { family: 'or-chinese', match: ['deepseek/', 'qwen/', 'moonshotai/', 'z-ai/', 'minimax/'], contextWindow: 256000, maxTokens: 65536, modalities: ['text', 'image'] },
  { family: 'ollama-local', match: ['ollama/'], contextWindow: 131072, maxTokens: 8192 },
]
