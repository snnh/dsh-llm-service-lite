/**
 * The one definition of a usable provider credential for this plugin.
 *
 * The harness used to export `assertUsableApiKey` from `@deepseek-ai/dsh-llm`;
 * `0.2.3-alpha.2` drops that export (and the `./api-key` module with it), so the
 * diagnosis lives here. The rule it encodes is a transport invariant rather
 * than one provider's policy: a key reaches an HTTP header, `fetch` refuses a
 * value outside printable ASCII, and a padded key has one unambiguous reading.
 * Trimming is therefore silent while every other defect is reported, and the
 * key itself never enters the message — echoing any part of a secret into a log
 * or a UI is the failure this diagnosis exists to avoid.
 *
 * @module dsh-llm-service-lite/api-key
 */

import { LlmError } from '@deepseek-ai/dsh-llm'

/**
 * Characters an HTTP header value carries verbatim and every known provider
 * key uses: printable ASCII, space excluded. Latin-1 is excluded deliberately:
 * a header could carry it, but no provider issues it, and admitting it trades a
 * locally explained refusal for an opaque 401.
 */
const LEGAL_API_KEY = /^[\x21-\x7E]+$/u

/** One supplied credential, judged: its trimmed value, or why it cannot be used. */
export type ApiKeyUse =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly reason: 'empty' | 'illegalCharacters' }

/**
 * Judge one *supplied* API key, trimming surrounding whitespace first.
 * @param raw - the key exactly as configured, stored, or typed.
 * @returns the trimmed key, or why it cannot be used.
 */
export function normalizeApiKey(raw: string): ApiKeyUse {
  const value = raw.trim()
  if (value.length === 0) return { ok: false, reason: 'empty' }
  if (!LEGAL_API_KEY.test(value)) return { ok: false, reason: 'illegalCharacters' }
  return { ok: true, value }
}

/**
 * Accept one supplied credential, or refuse it as unusable.
 * @param raw - the credential exactly as supplied.
 * @param pkg - the refusing package name, prefixed to the diagnostic.
 * @param ref - the credential reference the value resolved through.
 * @returns the trimmed, usable key.
 * @throws LlmError `INVALID_CREDENTIAL` naming the setting to fix, never the value.
 */
export function assertUsableApiKey(raw: string, pkg: string, ref: string): string {
  const checked = normalizeApiKey(raw)
  if (checked.ok) return checked.value
  throw new LlmError(
    checked.reason === 'empty'
      ? `${pkg}: the API key resolved from ${ref} is blank; set ${ref} to the raw key`
        + ' (the web Models page writes it) or export it in the launching environment'
      : `${pkg}: the API key resolved from ${ref} contains characters no HTTP header can carry;`
        + ` set ${ref} to the raw key alone (the web Models page writes it)`,
    'INVALID_CREDENTIAL',
  )
}
