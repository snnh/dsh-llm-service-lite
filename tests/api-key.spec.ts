/**
 * The credential check this plugin now owns: the harness dropped
 * `assertUsableApiKey` in `0.2.3-alpha.2`, and a key still has to be trimmed,
 * judged against what an HTTP header can carry, and kept out of the message.
 */
import { describe, expect, it } from 'vitest'
import { assertUsableApiKey, normalizeApiKey } from '../src/api-key.ts'

describe('normalizeApiKey', () => {
  it('trims silently: a padded key has one reading', () => {
    expect(normalizeApiKey('  sk-abc\t\n')).toEqual({ ok: true, value: 'sk-abc' })
  })

  it('refuses a blank key', () => {
    expect(normalizeApiKey('   ')).toEqual({ ok: false, reason: 'empty' })
  })

  it('refuses characters no header can carry', () => {
    expect(normalizeApiKey('sk-abc def')).toEqual({ ok: false, reason: 'illegalCharacters' })
    expect(normalizeApiKey('sk-ÿ')).toEqual({ ok: false, reason: 'illegalCharacters' })
  })
})

describe('assertUsableApiKey', () => {
  it('answers the trimmed key', () => {
    expect(assertUsableApiKey(' sk-abc ', 'pkg', 'VAR')).toBe('sk-abc')
  })

  it('names the setting, never the value', () => {
    const failure = ((): unknown => {
      try {
        assertUsableApiKey('   ', 'llm-service-lite', 'DEEPSEEK_API_KEY')
      } catch (error) {
        return error
      }
      return undefined
    })()
    expect(failure).toMatchObject({ code: 'INVALID_CREDENTIAL' })
    expect(String((failure as Error).message)).toContain('DEEPSEEK_API_KEY')
    expect(String((failure as Error).message)).toContain('blank')
  })
})
