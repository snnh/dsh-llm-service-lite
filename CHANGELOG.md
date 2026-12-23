# Changelog

All notable changes to `@snnh/dsh-llm-service-lite`. The package follows the
harness line it is built against: `peerDependencies` name that line, while this
package's own patch releases are independent.

## 0.6.0 — 2026-12-23

Adds decision-model configuration and per-model recommended configuration, and
moves the plugin to the MITNC-1.0 (MIT + NO CLAUDE) license.

- **Decision-model wires.** Profiles accept `systemone` and `openai-decisions`
  alongside the chat wires, with library endpoints as defaults, discovery
  support, protocol labels, and host/client schema parity. The harness LLM seam
  exposes chat streaming only, so decision routes resolve and configure while
  their calls wait for a decision seam; decision calls go through the library's
  `decide()`.
- **`@snnh/llm-api` `0.4.5`.** The runtime dependency is now `>=0.4.5`. The
  regenerated family table picks up GLM-5.4 and the refreshed Kimi K3 and
  decision families, and `extraBody` refuses the library's output-budget fields
  (`max_tokens`, `max_completion_tokens`, `max_output_tokens`,
  `maxOutputTokens`) in both the Host and browser guards.
- **Per-model recommended configuration.** The Models editor offers "Apply
  recommended" beside each model and in the expanded editor, with a
  recommendation summary panel (capacities, capabilities, request defaults, and
  source note); the bulk "Apply all recommended" action remains. The layout,
  mobile wrapping, singular notices, and localized labels were tightened.
  `thinkingStyle: adaptive` (Gemini's `thinkingLevel` spelling) is now accepted
  by the Host schema and the browser editor.
- **Documentation and license.** Both READMEs were condensed and rewritten. The
  license is now MITNC-1.0 (source-available; see `LICENSE`), and
  `package.json` declares `SEE LICENSE IN LICENSE`.
- **Verification.** Typecheck, 27 files / 425 tests, the family-table drift
  check, and the build pass.

## 0.5.3 — 2026-12-18

Follows DeepSeek Harness `0.3.0-rc.4` with `@deepseek-ai/cordis` `4.2.1`, and
`@snnh/llm-api` `0.4.3`. Minimum bounds stay at the harness `0.3.0-rc.1` line.

- **Tool-result images on chat-completions.** `@snnh/llm-api` `0.4.3` carries
  tool-result images on `openai-chat-completions` (inline in the tool message
  by default), so the adapter passes them through inside the tool result. The
  runtime dependency is now `>=0.4.3`; the Gemini native wire still refuses
  tool-result images, as the library documents.
- **Harness baseline moved to `0.3.0-rc.4`.** Every `@deepseek-ai/dsh-*`
  `devDependency` moves to rc.4 while every declared requirement keeps the
  rc.1 minimum (`cordis >=4.2.0`, `cordis-plugin-loader >=1.2.0`, the harness
  packages `>=0.3.0-rc.1`, `schemastery >=3.20.0`). The rc.3 → rc.4 packages
  used here differ only in version pins and documentation.
- **Preset refresh.** The regenerated family table picks up the `qwen4` family
  the 0.4.2 preset added. `pnpm run check` (typecheck, 27 files / 415 tests),
  the generator check, and the build pass.

## 0.5.2 — 2026-12-17

Follows DeepSeek Harness `0.3.0-rc.3` with `@deepseek-ai/cordis` `4.2.1`, and
switches every declared requirement from an exact or tilde pin to a minimum
bound.

- **Minimum-version requirements.** `peerDependencies` and runtime
  `dependencies` now use `>=` ranges — `@deepseek-ai/cordis >=4.2.0`,
  `@deepseek-ai/cordis-plugin-loader >=1.2.0`, the harness packages
  `>=0.3.0-rc.1`, `@deepseek-ai/schemastery >=3.20.0`, and `@snnh/llm-api
  >=0.4.1` — so a profile on the rc.1 line or any newer harness line, or with a
  newer library, satisfies them without an exact match. `devDependencies` stay
  pinned to the rc.3 line the test suite runs against.
- **The baseline moved, the code did not.** Among the packages this plugin uses,
  the rc.1 → rc.3 delta is version pins and documentation, plus additive client
  APIs (`openItem`, `plugins.item.control`) it does not depend on; `cordis`
  4.2.0 → 4.2.1, `cordis-plugin-loader` 1.2.0 → 1.2.1, and `schemastery`
  3.20.0 → 3.20.1 are manifest-only as well. `pnpm run check` (typecheck, 27
  files / 413 tests) and the build pass unchanged.
- **`minimumReleaseAgeExclude`** in `pnpm-workspace.yaml` names the rc.3 pairs
  pnpm installs beside the previous line's entries, rather than widening the
  freshness window.

## 0.5.1 — 2026-12-15

The repository review: credentials, request repair, and the settings surfaces
tightened, with the host and browser halves brought back in line.

- **Credentials.** An inline `apiKey` is judged like a resolved one: trimmed,
  and a blank or non-header value is refused with `INVALID_CREDENTIAL` naming
  the setting instead of sending the request unauthenticated. The settings page
  checks the credential-reference grammar (`^[A-Za-z_][A-Za-z0-9_]*$`) and the
  timer ceiling before a save, and the inline-key input keeps what was typed
  while the reference name beside it is edited.
- **Request repair.** Tool results pair with the assistant turn that asked for
  them, and a call id a later turn reuses (Gemini's per-response `call_1`) gets
  a distinct outgoing id for that request so the Messages wire keeps both calls
  and their results. A cut-off stream closes the blocks it opened before it
  reports `TRANSPORT`; a usage report charging cache writes only still reaches
  the reuse ledger.
- **Hardening.** `extraBody` keys and header names may not reach an object's
  prototype, model discovery is bounded by a 15 s ceiling, failure diagnostics
  redact header values, Bearer tokens and long token-shaped runs, a quota
  wording outranks a 401/403 status, and a catalog file must be a regular file
  under 16 MiB.
- **Settings surfaces.** Both surfaces write through the same per-route rules,
  a composition-declared route is no longer offered for removal, and the Models
  card detects a moved revision instead of repeating a stale apply. The page
  mirrors all 15 reserved extra-body fields (and prototype keys) and carries
  copy for `streamIdleTimeoutInvalid` / `defaultContextWindowInvalid`.
- **Runtime.** A dropped route's limiter stays until its in-flight work drains,
  on-demand model declarations are capped per route instance, the discovery
  handler is async, and the config write hook stops cloning three times per
  write. The family rule lookup is memoized.
- **Browser cost and cleanup.** The stylesheet is inserted once per document
  instead of per card, request images are base64-encoded once per attachment
  per request, stream accumulation uses chunk arrays, and the settings
  controller clones once per edit with memoized validation and stored-side
  comparison. Unused props, style keys, CSS rules and duplicated helpers are
  gone; comments now match the code.

## 0.5.0 — 2026-12-13

Prefix reuse, computed once and published for other plugins to display.

The harness carries a turn's prompt split — `inputTokens` read in full,
`cacheReadTokens` served from the provider's prefix cache — and leaves the ratio
to whoever shows it. A cache can only answer for text it has already seen, so
the most a turn can reuse is the prompt the previous turn on the same route and
model sent, and that is the ratio this release computes:
`cacheReadTokens(n) / prompt(n-1)`.

- **`prefixReuseOf(usage, previousPromptTokens?)`** states one turn's split, its
  reuse rate against the prompt that preceded it, and the share of its own
  prompt that came from cache. The two answer different questions: a long turn
  that reuses a short prefix has a high rate and a small share. A first turn
  states no rate — a cache warmed elsewhere can still give it a share, and
  treating that as a reuse rate would invent the denominator.
- **`PrefixReuseLedger`** keeps the totals per route and model. `of(provider,
  model?)` answers one model, or the route folded across its models;
  `snapshot()` answers every route and then every model, sorted. Each row states
  `turns`, `promptTokens`, `cachedTokens`, `freshTokens`, `reusableTokens`, the
  cumulative `rate`, `lastRate` for a live readout, `difference` — cached minus
  reusable, so a negative number is the part of the previous prefix that was not
  reused and a positive one means a longer shared prefix answered — and `share` /
  `lastShare`.
  Reuse is measured per model: a prefix cache answers for one model's tokenizer
  and weights, so a route that switched models carries no prefix over.
- **Every streamed turn is counted**: the adapter records each usage chunk into
  `adapter.reuse`, the same ledger a caller that builds the adapter itself reads.
- **The plugin provides it as a service**: `ctx.get(REUSE_SERVICE)` — the
  exported `'llmServiceLiteReuse'` — hands another plugin the ledger, so a status
  line or a configuration surface reads one object instead of re-deriving the
  ratio from the event stream. Route names are unique on the harness registry,
  so one ledger describes the whole process however many instances mounted
  routes into it; the first instance provides it and later ones reuse it.
- **The figures count recorded turns, not conversations.** The adapter is handed
  no session identity, so a turn is measured against the previous turn recorded
  for the same route and model. Two conversations interleaved on one route and
  model share that slot, and the later one's rate can read above 1 when the turn
  it was measured against was shorter. Serial use is the case the numbers
  describe.

## 0.4.3 — 2026-12-13

Follows `@snnh/llm-api` 0.4.1. That release is mostly a new capability rather
than a change to the wires this plugin speaks, so the adaptation is small:

- **The preset moved, the facts did not.** Regenerating
  `src/model-defaults.generated.ts` rewrote only the preset checksum and its
  checked date (`2026-12-06` → `2026-12-12`); every family, context window,
  output cap and modality list is byte-for-byte what 0.4.0's preset said. The
  new capability declarations the preset gained (`persistentReasoning`,
  `background` on the GPT-6.3 models) are deliberately not carried: they name a
  background lifecycle this adapter has no block for.
- **New stream events are ignored, not fatal.** 0.4.1 adds `reasoning_deadline`
  and `current_time` to the event union. `translateStream()` already ignores an
  event it has no block for (`server_tool`, `web_search_call`, and its `default`
  branch), so a Responses background snapshot that leaks one into a chat stream
  costs nothing.
- **`llm.responses.*` is not adopted.** The library grew a background lifecycle
  (`create` / `retrieve` / `cancel` / `wait` / `continue`) for long-running
  Responses jobs and `persistentReasoning: '24h'`. The harness seam has no
  request for a background task — a turn either streams or fails — so nothing
  here calls it. `llm.chat()` and `chatStream()` now refuse a request carrying
  background fields.
- **`extraBody` reserves what the library owns.** 0.4.1 protects its own
  request-mode fields on the wire — `store`, `background`, `background_options`,
  `previous_response_id`, `reasoning`, `service_tier`, plus the `input` /
  `contents` / `systemInstruction` bodies of the other wires — and refuses a
  configuration that sets one through `extraBody`. The reserved-key list in
  `src/profiles.ts` now mirrors that set, so such a profile is refused where it
  is written, naming the provider, instead of surfacing later as an
  `INVALID_CONFIG` diagnostic in the library's own vocabulary.

Worth knowing for consumers: the previously published 0.4.2 declares
`^0.4.0`, so a fresh install of it already resolves 0.4.1. This release is the
one whose committed table was cut against 0.4.1's preset, and it re-cuts the
dev lockfile.

## 0.4.2 — 2026-12-12

Verified against DeepSeek Harness `0.3.0-rc.1` with `@deepseek-ai/cordis`
`4.2.0` (tests: 25 files / 382 cases). The harness line moved from alpha.4 to
the `0.3.0` release candidate, so every harness pin and peer range follows it,
`cordis` and `cordis-plugin-loader` leave their alpha ranges for the stable
releases, and `schemastery` moves to `~3.20.0`. A profile pinned to the alpha.4
line needs the same step on its side: the peers are exact, not ranges over
lines.

No code of this package changed, because nothing it speaks to did. The
harness's own delta, read from the published sources:

- **`@deepseek-ai/dsh-llm`** changed one paragraph of documentation:
  `LlmImageRequestPrice.visualTokens` is now stated as *the adapter's* estimate
  for a retained image rather than a figure the harness supplies. That is what
  this adapter already returns — `imageRequestPricing()` prices the visual
  tokens from the route's declared accounting and hands the model-visible text
  alongside — so the contract moved to meet the code.
- **`@deepseek-ai/dsh-util-values`** exports `readBrowserModel` and
  `readBrowserUserAgent`; nothing here reads them.
- **`@deepseek-ai/dsh-client-ui-primitives`** adds a `DropZone` component and
  reworks `HoverCard`, `Menu` and Markdown rendering — the `SettingsForm` this
  plugin renders through is untouched.
- **`@deepseek-ai/dsh-client-ui-settings-models`** adds a guide link beside a
  provider error; the seats this plugin fills are unchanged.
- **`@deepseek-ai/dsh-client-ui-plugin-manager`** drops its
  `PluginsSettingsLink` export, which this plugin imported only for its type
  surface.
- **`@deepseek-ai/dsh-settings`** only wrote a second sentence onto
  `documentPath`'s doc comment.
- `dsh-attachment`, `dsh-credentials`, `dsh-timeout`, `dsh-launch-environment`,
  `dsh-client-store`, `dsh-client-ui-slots`, `dsh-client-ui-settings`,
  `dsh-client-ui-renderer`, `dsh-client-locale`, `dsh-api-remotes`,
  `cordis-plugin-loader` and `cordis` are identical to the alpha.4 sources.

## 0.4.1 — 2026-12-12

Follows `@snnh/llm-api` 0.4.0 (`^0.4.0`). No code of this package changed: the
wires, the seam, the failure mapping and the hand-written table are as they
were. What moved is the table the library's preset generates, which is why the
release exists at all:

- `gpt-6.3` (`gpt-6.3-astra`) is a family now: 1 050 000 context, 128 000
  output, text and image.
- The Baidu families were re-cut — `ernie-5` became `ernie-5.5`
  (`ernie-5.5-flash-preview` first, 1 000 000/1 000 000, text only) and
  `ernie-light-dt` appeared (1 000 000/131 072) — and `ernie-5.0` is no longer
  matched by the preset.
- Three prefixes were narrowed to the models still served upstream: `gpt-5`
  (`o3`/`o4` and the `gpt-5` sweep are gone, leaving the 5.2–5.6 regexes),
  `claude-` (an explicit list whose oldest entry is `claude-haiku-4-5`), and
  `doubao-` (the Seed 2.1/2.0, `character` and `evolving` names instead of
  every `doubao-` id).

A model matched only by the generated layer therefore may answer differently
than it did on 0.4.0 — a narrower table means those ids fall back to the
profile's own declarations, or to the harness's defaults, where they used to
inherit a family's numbers. Models the hand-written table covers are untouched.

## 0.4.0 — 2026-12-11

Verified against DeepSeek Harness `0.2.3-alpha.4` with `@deepseek-ai/cordis`
`4.2.0-alpha.3` (tests: 25 files / 381 cases). A new wire, and the replay
metadata that wire needs.

### Added

- **`google-generative-ai`, Gemini's native `generateContent` wire.** A profile
  now names a fourth protocol; the request path translates it to the library's
  own name for the same wire (`gemini-generate-content`), defaults the endpoint
  to `https://generativelanguage.googleapis.com/v1beta`, and serves the
  model-scoped `models/{model}:generateContent` path the library builds. The
  protocol is spelled the way the harness's Models page spells it, so one
  vocabulary covers both surfaces.
- **Thought signatures replay.** Gemini binds a signature to an answer and to a
  tool call, and refuses a follow-up turn that comes back without them. The
  harness's text and tool-call blocks have no field for one, so they ride the
  adapter-private replay envelope: version 2 writes `text` and `tool-call`
  entries beside the `reasoning` entries version 1 wrote, and an answer that
  carries a signature travels back as content parts rather than a joined
  string. A version-1 envelope from an older session still replays its
  reasoning.
- **Family facts now come from the library where it publishes them.**
  `@snnh/llm-api` ships a preset describing the families it is configured with;
  `build/generate-family-defaults.mjs` reduces it into
  `src/model-defaults.generated.ts`, a committed table CI re-generates and
  compares on every run. It sits below the hand-written table — this
  repository's research still wins — and carries only protocol-neutral facts
  (context window, output cap, input modalities), because the preset spells
  thinking knobs for the wire its provider speaks and lists one model under
  several. A Gemini model therefore needs no capacity of its own.
- **A Gemini route is discoverable.** The endpoint interrogation reads
  `GET {baseURL}/models` with `x-goog-api-key`, strips the `models/` prefix from
  the ids it lists, and keeps `inputTokenLimit`/`outputTokenLimit` as the
  candidate's capacities — the same surface every other protocol gets.

### Fixed

- **A replayed signature could land beside another block's text.** A turn with
  more than one reasoning block sent each signature with the *first* block's
  words whenever an earlier block had no replay metadata — a turn whose stream
  closed a reasoning block before its own end event, or one whose metadata was
  trimmed. Anthropic refuses a thinking block whose signature it did not issue,
  so such a follow-up turn failed with a 400. Each signature is now paired with
  the block it signed, and a block with nothing to replay still travels as text.
- **Identical `headers` written in a different key order emptied the route's
  headers.** The official-catalog conversion compared header sets by their JSON
  spelling, so two entries declaring the same headers in another order looked
  like a conflict and the whole set was dropped — including headers the endpoint
  requires. The sets are now compared by value.
- **A converted route silently lost an `ultra` effort level.** The conversion
  carried its own copy of the effort ladder, which stopped at `max`; the copy is
  gone and the shared vocabulary is read instead, so a level the file states is
  carried. A level this vocabulary does *not* have is now reported as not
  carried instead of disappearing.
- **The advanced `extraBody` editor kept text nobody was editing.** Discarding a
  draft, or resolving a conflict, replaced the stored value but left the
  textarea on the discarded JSON — and left its refusal blocking saves. The text
  now follows a value the editor did not stage.
- **A whole-number field could show one value while the draft held another.**
  A half-typed `1.5` or `0` was neither staged nor explained, and stayed on
  screen indefinitely. Such a text is now marked invalid while it is typed and
  put back to the staged value when the field loses focus.
- **`effort_only` routes sent a switch the style refuses.** A model declaring
  `effort_only` — the style that says the endpoint has no thinking switch, such
  as the researched Kimi K3 family — received `thinking: enabled` beside its
  effort level, which the library rejects, so every effort-bearing request on
  such a route failed before it left. Only a level that *is* a thinking mode
  now sends one; a mode the caller picked still travels, so an endpoint that
  cannot obey it answers with its own refusal instead of a request that quietly
  dropped the choice.

### Security

- **Model discovery no longer forwards a route's stored facts to an endpoint the
  route does not declare.** A draft that edited the endpoint field was
  interrogated with the saved route's static headers and its resolved
  credential, so an unsaved edit could redirect a stored secret to any host the
  field named. Those facts now travel only to the endpoint the route itself
  declares; a draft aimed elsewhere is read with nothing but the one-shot key
  the person typed for it.
- **A `catalog` file that is not valid JSON no longer quotes itself.** The
  parser's own message carries a snippet of the file it choked on, and that
  message reached a diagnostic the configuration surface displays. The failure
  now states that the file is not valid JSON, and nothing more of it.

### Changed

- **The `effort` vocabulary is documented as what it is: closed.** The profile
  schema has always refused a level outside `minimal`…`ultra`, while the comment
  and both READMEs said a gateway "declares its own vocabulary" — which a
  hand-written document cannot do. They now say that a profile chooses the
  subset its endpoint escalates through, that a spelling outside the list is
  refused where the profile is written, and that a differing vocabulary is
  configured through `extraBody` until the level is worth publishing for every
  route.
- **`systemPromptUpdate` and `toolUpdate` are refused by protocol, not by
  exception.** Both are carried as mid-history `system` parts, which only the
  Messages transport has; the refusal message now says so instead of naming the
  two OpenAI wires, which was already wrong for the fourth.

## 0.3.4 — 2026-12-11

Verified against DeepSeek Harness `0.2.3-alpha.4` with `@deepseek-ai/cordis`
`4.2.0-alpha.3` (tests: 25 files / 353 cases). The alpha.4 line ships no
migration guide — the harness's upgrade notes still end at `0.2.3-alpha.3` — and
none of what it did change reaches the seams this plugin drives, so the pins move
and no source file does.

### Changed

- **Harness `0.2.3-alpha.4`.** `cordis` moves to `4.2.0-alpha.3`, the loader to
  `1.2.0-alpha.3`, and `schemastery` to `3.20.0-alpha.3`; every harness package
  it pins moves with them.
- **A dispatch now finishes before it reports.** `cordis` runs every `emit`
  listener even when one throws, reports those failures together as one
  `AggregateError`, logs a rejected promise a listener returns, and skips a hook
  unregistered during the same dispatch. This package registers listeners and
  emits none of its own, so the change only makes its teardown safer: a listener
  disposed mid-dispatch is no longer called after its teardown.

### Not adopted

- **`errorMessage()` in `@deepseek-ai/dsh-error`.** The line adds one renderer for
  any thrown value, from `Error` to a cancellation reason object. This plugin
  reads failures through the harness's typed `LLMError` codes, which already
  carry the text a surface shows, so it declares the package as a peer without
  importing it — as before.
- **Gemini's fifth reasoning level.** `xhigh` joins the levels the harness's own
  Gemini route offers. This adapter's profile schema admits only the
  chat-completions, Messages, and Responses protocols, so a profile naming
  `google-generative-ai` is refused while that profile is validated, and the
  level list offered here is unchanged.

## 0.3.3 — 2026-12-06

Verified against DeepSeek Harness `0.2.3-alpha.3` with `@deepseek-ai/cordis`
`4.2.0-alpha.2` (tests: 25 files / 353 cases). `@snnh/llm-api` moves to `0.3.1`,
which answers the three points this plugin had to work around in `0.2.x`.

### Changed

- **Request defaults are declared, not assumed.** The library sends only what a
  caller states unless a model asks it to apply the defaults it declares. Every
  model this plugin builds now carries `defaults.apply: true`, which is what a
  profile's `defaults` always meant here: the temperature, nucleus cutoff, top-k
  or output cap a model sends when the caller names none, with the caller's own
  value always winning. The Messages wire no longer needs its own extra-body
  copy of those fields — the library spells them, defaults included.
- **`ChatRequest` is a normal request again.** The library splits a mapped
  message list from the raw-body escape hatch, so `chatRequestOf` states
  `NormalizedChatRequest` and every consumer sees a required `messages` array.
- **The route's family is declared, though it is optional.** A model that
  resolves through its provider alone is a warning rather than the error it was
  in `0.2.0`; the route states the one family it is anyway, so it describes its
  own shape instead of relying on that fallback.

### Fixed

- **Failure classification reads codes, not prose.** `RATE_LIMITED`,
  `QUOTA_EXHAUSTED` and `INVALID_TOOL_ARGUMENTS` are the library's own codes
  now, so the translation no longer matches Chinese provider wording to tell a
  throttled route from an exhausted balance or a truncated argument stream —
  the three conditions a recovery policy treats differently.
- **Capability declarations are stated as the profile states them.** Levels a
  route declares without a thinking style are no longer withheld: the library
  defers an unsupported declaration to the request that actually uses it, so
  under-declaring would only turn a servable route into a rejected request.

## 0.3.2 — 2026-12-06 (withdrawn)

This release was published and then withdrawn a few minutes later. Its changes
are part of `0.3.3`, which supersedes it and is the first release on
`@snnh/llm-api` 0.3.x. The notes below stand as a record of what it contained.

`@snnh/llm-api` publishes to the registry now, and this release moves onto that
publication: the wires this plugin reaches for are the registry's `0.2.0`
rather than a commit pinned in `dependencies`, so a deployment upgrades one
dependency instead of waiting for a plugin release. `0.2.0` also resolves a
family for every declared model, which a route has to state.

### Changed

- **The wires come from the registry.** `@snnh/llm-api` is a normal
  `dependencies` range (`^0.2.0`) instead of `github:snnh/llm-api#<commit>`. The
  published tarball carries its own `dist/`, so installing this package needs no
  build-script allowance: the `allowBuilds` entry and the `--ignore-scripts`
  advice are gone from the README, and no git dependency remains in the
  workspace file.
- **A level the wire cannot carry is not declared.** `@snnh/llm-api` spells a
  reasoning level through the route's `thinkingStyle` and has nothing to spell
  it with otherwise; 0.2.0 states that consequence as a configuration error that
  refuses the whole route. A profile that declares `effort` or `thinking` modes
  without a style therefore keeps advertising those levels to the harness — the
  selector a user picks from is unchanged — while the library is told only what
  the wire can carry: `effort_only` consumes effort and not the thinking switch,
  and `fixed` thinking has no `disabled` state to declare.
- **Every route declares its family.** `@snnh/llm-api` 0.2.0 resolves a family
  for each declared model, and a model entry that reaches none is a `NO_MATCH`
  error that refuses every request on the route. Each route now declares the one
  family it is — provider states the wire and the endpoint, models state their
  own capacities — and binds every model to it, including the throwaway
  configuration discovery builds. Nothing is inherited from the family; it
  exists so the library's vocabulary is satisfied without restating facts a
  profile already states more precisely.

### Fixed

- **A stream cut off mid-turn is retryable on every wire.** 0.2.0 reports a
  chat-completions, Responses, or Messages stream that closes without a terminal
  event the same way; this plugin already turns that reason into a retryable
  `TRANSPORT` failure, so the recovery layer now repeats all three wires instead
  of only the one that reported it before.
- **A history cut off by an interrupted turn stays sendable.** 0.2.0 pairs
  Anthropic `tool_use`/`tool_result` strictly and rejects an unanswered call.
  The history this plugin builds already answers every call whose result never
  arrived (`MISSING_RESULT_TEXT`) and drops results whose call is gone, so such
  a session still sends a valid request — verified against the strict default
  rather than by asking the library to relax it.

### Added

- **Discovered capacities.** Discovery candidates now carry the context window
  and output cap the endpoint advertises (`context_length` and its spellings),
  so a model adopted from a listing arrives with its real limits instead of the
  route's defaults.

## 0.3.1 — 2026-11-29

Verified against DeepSeek Harness `0.2.3-alpha.3` with `@deepseek-ai/cordis`
`4.2.0-alpha.2` (tests: 25 files / 351 cases). The harness line moved within
`0.2.3`: every pin and peer range follows it, and the package absorbs the two
additions that line made.

### Changed

- **Harness `0.2.3-alpha.3`.** `cordis` moves to `4.2.0-alpha.2`, the loader to
  `1.2.0-alpha.2`, and `schemastery` to `3.20.0-alpha.2`; every harness package
  it pins moves with them.
- **`INVALID_TOOL_ARGUMENTS`.** A tool call whose streamed arguments never
  became valid JSON now carries the harness's own retryable code instead of the
  terminal `INVALID_REQUEST` the library reports — one attempt is what a
  truncated argument stream is worth, and the default retry policy repeats it.
- **The renderer's standard kit.** A slot component now also receives
  `useDocumentPortal` and `useDocumentViewport`, so the page's props type names
  them and the specs stub them. The page itself needs neither: it composes the
  settings form the Plugins page already seats.

### Fixed

- **A cancelled discovery leaves nothing unobserved.** A discovery abandoned
  before its request started returned `ABORTED` and never looked at the library
  promise it had already created, so the request settled as an unhandled
  rejection once its endpoint closed. Vitest 4 fails a run over one, which is
  how CI caught it.

## 0.3.0 — 2026-11-28

Verified against DeepSeek Harness `0.2.3-alpha.2` with `@deepseek-ai/cordis`
`4.2.0-alpha.1` (tests: 25 files / 349 cases). The protocol wires are no longer
implemented here: they come from [`@snnh/llm-api`](https://github.com/snnh/llm-api),
pinned to a commit in `dependencies`. This plugin keeps the provider profiles,
the configuration surfaces, and everything the harness seam asks of an adapter.

### Changed

- **Transport delegation.** `src/chat-completions.ts`, `src/anthropic-messages.ts`,
  `src/anthropic-stream.ts`, `src/openai-responses.ts`, `src/responses-stream.ts`,
  `src/sse.ts`, and `src/image-output.ts` are gone. `src/runtime.ts` builds one
  library instance per route from the resolved profile, `src/request.ts` carries
  the durable history into the library's request vocabulary (pairing repair
  included), `src/stream.ts` rebuilds harness blocks from the library's events,
  and `src/discovery.ts` interrogates endpoints through the library, keeping
  `DISCOVERY_FAILED` for a listing it cannot read and the endpoint's own code
  (`AUTH`, `RATE_LIMIT`, `SERVER`) when one answered. The library
  is configured with one attempt per call and no admission queue of its own: the
  provider retry policy stays with `dsh-llm-retry`, and admission stays with the
  abortable per-route limiter, whose queue a caller can leave.
- **Failure taxonomy kept intact.** `src/failure.ts` classifies from the facts
  the library exposes rather than from its code alone, because the two
  vocabularies disagree where it matters: a provider rate limit stays the
  retryable `RATE_LIMIT` instead of the library's `QUOTA`, an exhausted balance
  stays terminal `QUOTA`, `401`/`403` are `AUTH`, `5xx` is `SERVER`, and an
  oversized prompt — including Anthropic's `prompt is too long` and
  `request_too_large` — is `CONTEXT_WINDOW_EXCEEDED` so compaction runs.
- **Messages-wire parity.** The library maps a request's sampling fields onto
  the two OpenAI wires only, so `temperature`, the profile's `topP`/`topK`, and
  stop sequences travel to a Messages route through the library's extra-body
  channel, spelled `top_p`/`top_k`/`stop_sequences`. An assistant turn that
  carries nothing keeps its place as `[context trimmed]`: the protocol reads
  the history as alternating roles and refuses an empty turn.
- **Reasoning replay.** Signed thinking keeps its provider value in one
  adapter-private envelope on the terminal `finish`, keyed by emitted block
  index (`src/replay.ts`). A Messages turn whose signatures are all gone sends no
  reasoning rather than a request the endpoint rejects, and an envelope another
  adapter or an older schema wrote reads as "nothing to replay".
- **Harness `0.2.3-alpha.2`.** The `internal/config` candidate hook receives the
  fiber being validated as its first argument (it used to be `this`), so the
  write guard follows the new signature; a fiber keeps the resolved document —
  the one carrying volatile references — on `effectiveConfig` while `config` is
  the raw input; `assertUsableApiKey` left `@deepseek-ai/dsh-llm`, so the same
  diagnosis lives in `src/api-key.ts`; `ImageRequestTarget` now states
  `maxImageBytes` and `imageTargetBytes` instead of `maxBytes`.
- **Node 24.** `engines` names `>=24.0.0`, which both `0.2.3-alpha.2` and
  `@snnh/llm-api` require; the CI matrix runs Node 24 once.
- **A clean build.** `pnpm run build` clears `lib/` before it emits, so a module
  deleted from `src/` cannot leave a declaration behind in the published
  tarball — the seven removed wires had outlived their sources there.

### Removed

- **Generated image output.** `capabilities.imageOutput` is gone: the library's
  unified event stream models text, thinking, and tool calls, not pictures, so
  the adapter would have had to declare a capability nothing behind it could
  carry. Input images, their projection through the attachment provider, and
  visual-token pricing are unchanged. `outputModalities` now states `text` for
  every route.
- **The wire-level specs.** `chat-completions`, `anthropic-messages`,
  `anthropic-stream`, `openai-responses`, `responses-stream`, `sse`,
  `image-output`, and `errors` no longer describe this package's code; the
  library's own suite covers those wires. New specs cover the seam this package
  still owns: `runtime`, `request`, `stream`, `failure`, and `api-key` —
  reasoning replay is exercised through `request` and `stream` — plus the
  adapter against a mock endpoint.

### Added

- `@snnh/llm-api` as a pinned git dependency, with the `allowBuilds` entry this
  repository and installing profiles need; `pnpm-workspace.yaml` carries it.
- `src/runtime.ts` declares a model the profile left out on demand — the same
  facts `resolveModel` reports — so an endpoint described only by family
  defaults still serves the ids a session names.

## 0.2.1 — 2026-10-19

### Changed

- **Readable model catalog.** The 34-model editor is now a compact, filterable
  list with one expanded editor instead of one full card per model. Capacity
  and reasoning facts stay visible in the row; editing a row no longer pushes
  the page to six figures of vertical height.
- **Reasoning controls that match the model.** Effort levels and thinking
  modes are localized pill toggles. The editor shows the documented levels a
  family publishes and warns when a model declares none, so the chat model
  picker no longer silently loses its reasoning selector.
- **`Fill capabilities`.** The documented family defaults fill only fields a
  profile left open. A resolved schema may materialize an unset capability list
  as `[]`; those lists are now treated as unset both in the editor and in the
  request-path profile resolver, so composed profiles get their family's
  reasoning ladder instead of an empty selector.
- **Advanced request body.** `extraBody` is a collapsed disclosure, opens only
  when the profile actually carries fields, and explains that harness-owned
  request fields stay owned by the adapter.
- **Thinking-switch labels.** `thinking`, `fixed`, `enable_thinking`, and
  `effort_only` are described in operator language instead of internal wire
  spellings.
- **Models footer builder.** The section-level add form now forwards the
  credential and model-discovery operations, so its connection test and API-key
  save work exactly like the plugin page's builder.
- **Visual system.** Buttons, inputs, switches, chips, sections, and empty
  states share one scoped stylesheet with `--dsw-*` tokens and dark-mode-safe
  fallbacks; the layout collapses to one column in the narrow settings modal.

### Verified

- `pnpm run check` (typecheck + 476 tests) and `pnpm run build`.
- Live Web UI: Models → 配置服务商 → 补全能力 filled 27 models; `glm-5.3`
  then exposed `Default / Low / High / Max` in the chat reasoning picker.

## 0.2.0 — 2026-10-19

Verified against DeepSeek Harness `0.2.1-rc.2` (tests: 28 files / 473 cases).
This release puts provider configuration on the page operators already use:
the Models settings page.

### Fixed

- **Anthropic Messages overflow recovery.** Anthropic's canonical
  `400 prompt is too long: … tokens > … maximum`, its `request_too_large`
  wording, and the Bedrock spelling now classify as `CONTEXT_WINDOW_EXCEEDED`,
  so `dsh-compaction-basic` can compact and retry instead of the turn failing
  permanently; an exhausted credit balance classifies as `QUOTA`. A stream that
  stops with the documented `model_context_window_exceeded` reason now raises
  the same overflow error instead of completing a truncated turn as a normal
  stop.
- **Tool-result images on the chat-completions wire.** An image a tool returned
  (for example `read_image`) is carried as one synthetic user turn after the
  batch's tool messages, matching what the other two wires already did, instead
  of being silently dropped.
- **SSE framing.** A final event the connection closes without a trailing blank
  line (`[DONE]`, `message_stop`, `response.completed`) is dispatched instead of
  being lost and turning a complete turn into a retryable `TRANSPORT` failure.
  Buffered events are bounded at 8 MiB, empty `data:` keepalives are ignored
  without losing the idle pulse, and a connection cut off mid-frame is reported
  as retryable rather than malformed.
- **Anthropic Messages content-block start.** Initial `text`, `thinking`,
  `signature`, and whole `tool_use.input` stated on `content_block_start` are
  honoured; a tool call whose input never streamed is assembled with valid `{}`
  arguments rather than an empty string.
- **OpenAI Responses reasoning.** An encrypted reasoning payload that appears
  only in the terminal `response.completed` item is retained for replay;
  plain-text reasoning is replayed only for history this exact provider and
  model produced; assembled reasoning no longer ends with a stray blank line.
- **chat-completions terminal handling.** A clean stream with no content reports
  `EMPTY_RESPONSE`, and usage counters are validated as non-negative safe
  integers.
- **Route names shared with another mounted adapter.** On a stock upstream
  profile the shipped `llm-pi-ai` catalog already declares common names such as
  `deepseek` and `openai`; a profile claiming one is now reported and skipped
  (the rest of the mount serves), re-attempted when the name is released, and a
  write that newly claims such a name is refused where it is written. Previously
  one such name aborted the whole plugin mount.
- **Stream cleanup on timeout/abort.** The adapter no longer awaits the drain of
  an abandoned provider request, so an idle timeout or caller abort surfaces
  `TIMEOUT`/`ABORTED` instead of hanging the turn.
- **Request-image projection seam.** The adapter now overrides
  `imageRequestTarget` (harness `0.2.1-rc.2`), reporting the resized image
  actually sent to the endpoint, so coordinate consumers (for example CUA) no
  longer map against the source dimensions.
- **Profile edits.** Changing `maxConcurrent` re-tunes the route's existing
  admission queue instead of splitting it across two limiters; a profile can
  always be disabled even when it is already unserviceable; a converted official
  catalog is sanitized (capacities, headers, request defaults) and every dropped
  value is reported instead of failing later in the runtime.
- **Model discovery.** The listing is protocol-aware (Anthropic
  `/v1/models` with `x-api-key` and `anthropic-version`, OpenAI-compatible
  `/models` with bearer auth), honours the drafted endpoint over the stored one,
  merges the route's configured headers, validates a one-shot key, and bounds
  the reply at 4 MiB with explicit `DISCOVERY_FAILED`/`INVALID_REQUEST`/
  `INVALID_CONFIG` outcomes.

### Changed

- Development baseline moved to harness `0.2.1-rc.2` and cordis `4.0.5`, with
  the runtime `dsh-util-values` dependency on the same line. The
  `^0.2.1-alpha.2` peer ranges still admit the alpha line.
- The unused `@deepseek-ai/cosmokit` runtime dependency was dropped (it remains
  a development dependency because `preserveSymlinks` type resolution needs the
  root copy next to the peers).
- Both READMEs corrected: profiles are configured in the profile's
  `cordis.patch.yml` (the upstream Models page has no editor for this adapter
  family), same-id patch rows replace the earlier row and its whole config
  rather than mounting twice, the per-wire output-cap behavior is stated, route
  names must be unique across mounted adapters, and the full route/model field
  reference is documented.

### Added

- **Models page configuration seats and full add-provider builder.** Every
  `llm-service-lite` card on **Settings → Models** now gets the plugin's editor
  (protocol, endpoint, credential, request behavior, extra body, connection
  test, model catalog) and the section footer gets the same builder. The builder
  offers DeepSeek, OpenAI, Anthropic, DashScope, Qianfan, GLM, Kimi, Moonshot,
  OpenRouter, Ollama, Tencent Cloud, local vLLM/SGLang, and a custom route; it
  tests the drafted endpoint before writing and stores a typed key only after
  the profile write lands.
- **Archived capability editor.** Effort levels and thinking modes are edited
  as checkbox groups, the thinking switch uses labeled choices, and the model
  catalog keeps modalities, image output, tools, reasoning-content, and
  encrypted Responses replay declarations. The extra request body is a JSON
  editor that refuses harness-owned fields and blocks a save on malformed text.
- `pnpm run check` (source typecheck, test typecheck, full suite) and
  `pnpm run typecheck:tests`; CI now runs it on Node 22 and 24.
- Unit suites for SSE framing, model discovery, and the live-configuration
  lifecycle (volatile updates, withdrawal, write-time validation, credentials
  service, optional dsh-lite model-defaults seam).
- `imageRequestTarget` parity coverage and collision/mount-degradation coverage.
