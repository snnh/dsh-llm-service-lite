/**
 * The one contract the library keeps to itself: which request-body keys its
 * adapters own.
 *
 * This plugin refuses such a key in `extraBody` earlier than the library would,
 * and names the provider while doing it — which is only worth anything while
 * the two lists agree. The library's set grows with its features (0.4.1 added
 * the background lifecycle's fields and 0.4.5 the output budgets), so the
 * comparison lives in the suite rather than in a review.
 */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { RESERVED_BODY_KEYS, resolveProfiles } from '../src/profiles.ts'

/**
 * Keys this adapter reserves on top of the library's set: `stream_options` is
 * the chat-completions usage switch, which this plugin writes from
 * `includeUsage` and which no profile may override.
 */
const OURS_ALONE: readonly string[] = ['stream_options']

/**
 * The library's protected body keys, read from the module that declares them.
 * The package's `exports` map does not expose them, so the compiled module is
 * resolved from the manifest and loaded by path.
 * @returns the wire keys the library's adapters own, in declaration order.
 */
async function libraryProtectedKeys(): Promise<readonly string[]> {
  const require = createRequire(import.meta.url)
  const manifest = require.resolve('@snnh/llm-api/package.json')
  const target = pathToFileURL(join(dirname(manifest), 'dist', 'params.js')).href
  const loaded = await import(target).catch((error: unknown) => {
    throw new Error(
      'llm-service-lite: cannot read the protected body keys of @snnh/llm-api;'
      + ` if the package moved them, update this check (${String(error)})`,
    )
  }) as { PROTECTED_BODY_KEYS?: readonly string[] }
  const keys = loaded.PROTECTED_BODY_KEYS
  if (!Array.isArray(keys) || keys.length < 5) {
    throw new Error('llm-service-lite: @snnh/llm-api no longer publishes a recognizable PROTECTED_BODY_KEYS')
  }
  return keys
}

/** Escape a literal so it can be matched by the refusal message's pattern. */
function literal(key: string): RegExp {
  return new RegExp(`reserved field "${key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}"`, 'u')
}

describe('the library’s protected body keys', () => {
  it('are every one of them reserved by this plugin’s extraBody guard', async () => {
    const library = await libraryProtectedKeys()
    const missing = library.filter(key => !RESERVED_BODY_KEYS.includes(key))
    expect(missing, `reserve ${missing.join(', ')} in RESERVED_BODY_KEYS`).toEqual([])
  })

  it('leave this plugin’s own reservation the only extra one', async () => {
    const library = await libraryProtectedKeys()
    const extras = RESERVED_BODY_KEYS.filter(key => !library.includes(key))
    expect(extras).toEqual([...OURS_ALONE])
  })

  it('each refuse a profile that sets one through extraBody', async () => {
    for (const key of await libraryProtectedKeys()) {
      expect(() => resolveProfiles({
        gateway: { interfaceType: 'openai-chat-completions', baseURL: 'https://gateway.test', extraBody: { [key]: 1 } },
      }), key).toThrow(literal(key))
    }
  })
})
