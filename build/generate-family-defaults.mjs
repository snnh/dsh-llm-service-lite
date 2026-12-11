#!/usr/bin/env node
/**
 * Generate this adapter's fallback family table from the library's own preset.
 *
 * `@snnh/llm-api` ships the model facts it ships its own configuration with
 * (`presets/*.yaml`). Those facts are the ones this adapter would otherwise
 * have to copy: a family's documented context window, output capacity, and
 * input modalities. Copying them would make two tables drift apart, so this
 * script reads the preset and writes the reduced table into
 * `src/model-defaults.generated.ts`, which is committed and regenerated on
 * demand (`pnpm run generate:defaults`). CI re-runs it with `--check` and fails
 * on any difference, so the committed table can never lag behind the library.
 *
 * What is carried, and what is deliberately not:
 *
 * - **Carried:** `contextWindow`, `maxOutput`, and `capabilities.modalities` —
 *   protocol-neutral facts about a model.
 * - **Not carried:** `effort`, `thinking`, `thinkingStyle`, `reasoningContent`.
 *   The preset spells them for the wire its provider speaks, and it lists the
 *   same model under several wires, so importing them would apply one
 *   provider's spelling to another route. Its effort ladder also names `none`,
 *   which this adapter's vocabulary does not have.
 *
 * Usage:
 *   node build/generate-family-defaults.mjs           # write the table
 *   node build/generate-family-defaults.mjs --check   # fail when it is stale
 */
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const target = join(root, 'src', 'model-defaults.generated.ts')

/** Every input modality this adapter's vocabulary has; anything else is dropped. */
const MODALITIES = new Set(['text', 'image', 'video'])

/** The preset's own statement of when its facts were checked. */
const CHECKED = /核对日期[：:]\s*(\d{4}-\d{2}-\d{2})/u

/**
 * Read the preset files the library ships.
 * @returns one entry per file, in file-name order.
 */
async function presetFiles() {
  const require = createRequire(import.meta.url)
  const manifest = join(dirname(require.resolve('@snnh/llm-api/package.json')), 'presets')
  const names = (await readdir(manifest)).filter(name => name.endsWith('.yaml') || name.endsWith('.yml')).sort()
  if (names.length === 0) throw new Error(`the library ships no preset in ${relative(root, manifest)}`)
  return names.map(name => ({ name, path: join(manifest, name) }))
}

/**
 * Reduce one family entry to the facts this adapter carries.
 * @param family - one `families[]` entry of a preset.
 * @returns the reduced entry, or undefined when it states no model-id pattern.
 */
function reduceFamily(family) {
  if (typeof family?.id !== 'string' || family.id.length === 0) return undefined
  const match = Array.isArray(family.match) ? family.match.filter(pattern => typeof pattern === 'string' && pattern.length > 0) : []
  if (match.length === 0) return undefined
  const capabilities = family.capabilities ?? {}
  const modalities = Array.isArray(capabilities.modalities)
    ? capabilities.modalities.filter(modality => MODALITIES.has(modality))
    : []
  return {
    family: family.id,
    match,
    ...positive(family.contextWindow) === undefined ? {} : { contextWindow: positive(family.contextWindow) },
    ...positive(family.maxOutput) === undefined ? {} : { maxTokens: positive(family.maxOutput) },
    ...modalities.length === 0 ? {} : { modalities },
  }
}

/** One positive safe integer, or undefined for anything else. */
function positive(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

/** JSON with the spacing a source file wants: two spaces, no quoting noise. */
function literal(value) {
  if (Array.isArray(value)) return `[${value.map(entry => literal(entry)).join(', ')}]`
  if (typeof value === 'string') return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`
  return String(value)
}

/**
 * Render one family entry as the source lines a reader can scan.
 * @param entry - reduced family entry.
 * @returns the entry's lines, comma-terminated by the caller.
 */
function renderEntry(entry) {
  const fields = [`family: ${literal(entry.family)}`, `match: ${literal(entry.match)}`]
  if (entry.contextWindow !== undefined) fields.push(`contextWindow: ${literal(entry.contextWindow)}`)
  if (entry.maxTokens !== undefined) fields.push(`maxTokens: ${literal(entry.maxTokens)}`)
  if (entry.modalities !== undefined) fields.push(`modalities: ${literal(entry.modalities)}`)
  return `  { ${fields.join(', ')} },`
}

/** The whole generated module, as text. */
async function render() {
  const files = await presetFiles()
  const seen = new Set()
  const entries = []
  const sources = []
  let checked = undefined
  for (const file of files) {
    const raw = await readFile(file.path, 'utf8')
    const document = parse(raw)
    const digest = createHash('sha256').update(raw).digest('hex')
    sources.push({ name: file.name, digest })
    checked ??= CHECKED.exec(raw)?.[1]
    for (const family of document?.families ?? []) {
      const entry = reduceFamily(family)
      // A family the preset declares twice keeps its first entry: this table is
      // matched top-down, so a second one could never win.
      if (entry === undefined || seen.has(entry.family)) continue
      seen.add(entry.family)
      entries.push(entry)
    }
  }
  if (entries.length === 0) throw new Error('the library preset declares no family this adapter can carry')

  const source = sources.map(entry => `@snnh/llm-api/presets/${entry.name}`).join(', ')
  const digest = sources.map(entry => entry.digest).join(', ')
  return `/**
 * Family facts read from \`@snnh/llm-api\`'s own preset.
 *
 * GENERATED FILE — do not edit. \`pnpm run generate:defaults\` writes it, and CI
 * re-runs that generator with \`--check\`, so the committed table cannot drift
 * away from the library it cites.
 *
 * Only protocol-neutral facts are carried — the context and output capacity a
 * family documents, and the input modalities it accepts. The preset's \`effort\`,
 * \`thinking\`, \`thinkingStyle\`, and \`reasoningContent\` stay behind: it spells
 * them for the wire its provider speaks, the same model appears under several
 * wires, and its effort ladder names \`none\`, which this adapter's vocabulary
 * does not have. Those declarations belong to the hand-written table in
 * \`model-defaults.ts\`, which this one only answers for when it speaks for a
 * model at all.
 *
 * Source: ${source}
 * sha256: ${digest}
 * Checked: ${checked ?? 'unknown'} (the preset's own statement)
 */
import type { Modality } from './config.ts'

/** One family the library's preset declares, reduced to the facts this adapter carries. */
export interface LibraryFamilyDefault {
  /** Family slug, surfaceable in diagnostics when a default is applied. */
  readonly family: string
  /**
   * Model-id patterns, in the library's own spelling: a pattern that starts
   * with \`^\` or ends with \`$\` is a regular expression, and every other one is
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
export const LIBRARY_PRESET_SOURCE = ${literal(source)}

/** The date the preset says its own facts were checked against the vendors. */
export const LIBRARY_PRESET_CHECKED = ${literal(checked ?? 'unknown')}

/** Every family the preset declares, in preset order. */
export const LIBRARY_FAMILY_DEFAULTS: readonly LibraryFamilyDefault[] = [
${entries.map(entry => renderEntry(entry)).join('\n')}
]
`
}

const text = await render()
if (process.argv.includes('--check')) {
  let current
  try {
    current = await readFile(target, 'utf8')
  } catch {
    console.error('family defaults: src/model-defaults.generated.ts is missing; run `pnpm run generate:defaults`')
    process.exit(1)
  }
  if (current !== text) {
    console.error('family defaults: src/model-defaults.generated.ts is stale; run `pnpm run generate:defaults`')
    process.exit(1)
  }
  console.log('family defaults: up to date')
} else {
  await writeFile(target, text)
  console.log(`family defaults: wrote ${relative(root, target)}`)
}
