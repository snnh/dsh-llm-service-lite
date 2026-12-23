# @snnh/dsh-llm-service-lite

English | [中文](README.zh.md) · [![npm](https://img.shields.io/npm/v/@snnh/dsh-llm-service-lite?style=flat-square)](https://www.npmjs.com/package/@snnh/dsh-llm-service-lite) [![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

> **Community plugin, not an official DeepSeek package.** Maintained by [snnh](https://github.com/snnh). DeepSeek doesn't publish or support it; please file issues in this repository.

## What it does

`@snnh/dsh-llm-service-lite` lets DeepSeek Harness talk to third-party model endpoints without an installed catalog in the way. Describe each endpoint in a self-contained profile — protocol, base URL, credentials, request tweaks, and the models it serves — and the plugin turns it into a live route.

The HTTP work belongs to [`@snnh/llm-api`](https://www.npmjs.com/package/@snnh/llm-api): request bodies, authentication, retries, SSE framing, error classification, and model listing. This plugin owns the seam around it — what the harness expects from an adapter and what durable sessions need across turns. A local vLLM box, a regional model API, and a corporate proxy all take the same path.

- **One profile, one route.** Wire, endpoint, credential, concurrency, image settings, and model catalog live together.
- **Four chat wires, two decision wires.** OpenAI-compatible chat completions, Anthropic Messages, OpenAI Responses, and Gemini `generateContent`, plus `systemone` and `openai-decisions` configuration.
- **Declarations, not guesses.** A capability you declare is either honoured or refused by name — never accepted with nothing behind it.
- **A UI for humans.** Edit, discover, and fill models with recommended defaults from the Models and Plugins pages.

## Contents

[Install](#install) · [Mount](#mount) · [Route names](#route-names) · [Compatibility](#compatibility) · [Use this package](#use-this-package) · [Failures and recovery](#failures-and-recovery) · [Prefix reuse](#prefix-reuse) · [How it works](#understand-the-implementation) · [Model experience](#model-experience) · [Limitations](#known-limitations-and-deferred-work) · [Development](#development)

---

<a id="install"></a>
## Install

A harness loads plugins from each profile's own installation, so install into a profile rather than into the harness itself:

```sh
# From the published package:
dsh plugin --profile web add @snnh/dsh-llm-service-lite

# Or from this repository. pnpm builds the checkout during install; let the
# profile allow that first by adding the key it prints under `allowBuilds` in
# <profile>/pnpm-workspace.yaml, then run the command again.
dsh plugin --profile web add github:snnh/dsh-llm-service-lite
```

The wires come from `@snnh/llm-api`, a normal registry dependency installed alongside this package with no build step of its own. Want a newer wire? Upgrade that one dependency.

<a id="mount"></a>
## Mount

The package is a bundle (`dsh.bundle.patch`), so installing it also mounts its `llm-service-lite` row. It stays dormant until a profile declares a provider.

You can edit the same config in two places:

- **Web UI:** open **Plugins**, pick this bundle, open `llm-service-lite`, and choose **Configure**.
- **By hand:** edit `$DSH_HOME/profiles/<profile>/cordis.patch.yml` (**Settings → Open configuration file** opens it) and add `providers` under the row's `config`:

```yaml
- id: llm-service-lite
  name: '@snnh/dsh-llm-service-lite'
  config:
    providers:
      # one profile per endpoint
```

Refresh the Web UI once after installing; the browser half loads with the next shell boot.

The UI isn't just a form. The plugin fills the **Models** page's adapter-family seats, so every `llm-service-lite` provider card gets its own editor, and the section gets an add-provider builder (preset, route, protocol, endpoint, optional key, connection test). The model catalog is filterable; expand a model to edit capacities and capabilities, or apply the documented recommended configuration to one model — or all of them. The recommendation panel lists the documented values before you apply them. `extraBody` sits behind **Advanced**, and malformed JSON blocks a save. Fields the editor doesn't render (`headers`, image budgets and `imageTokens`, `catalog`, `retryPolicy`, `replayReasoning`, `systemPromptUpdate`/`toolUpdate`, per-model `defaults`) are preserved and still editable in the patch.

Managed profiles should reference credentials instead of carrying them. Set `apiKeyEnv` to a name (e.g. `DEEPSEEK_API_KEY`) and store the secret through the harness credential service, export it in the launching environment, or put it in the harness home's `.env`. The reference is resolved per request; if nothing resolves, the request fails with `MISSING_CREDENTIAL` rather than going out unauthenticated. Inline `apiKey` works for OWCode imports: surrounding whitespace is trimmed, and a blank or header-unsafe value is refused with `INVALID_CREDENTIAL` naming the setting.

Mount it once. If a composition already has an `llm-service-lite` row (the archived [dsh-lite](https://github.com/snnh/dsh-lite) fork shipped one), install without activating the bundle — `dsh plugin --profile web add -D @snnh/dsh-llm-service-lite` — and configure the existing row. Patch layers never deep-merge: a later same-id insert replaces the row and its **whole `config`**, silently dropping what the first row configured.

<a id="route-names"></a>
## Route names

Route names must be unique across the adapters mounted in one composition. Stock profiles ship `llm-pi-ai` with common vendor names already taken (`deepseek`, `openai`, `anthropic`, and friends), so pick an endpoint-specific id like `deepseek-direct` or `company-gateway`.

A profile whose name another adapter owns is skipped with a warning naming the owner while the rest register; a new profile claiming a taken name is refused at write time. Renaming the route is the repair. The first-party DeepSeek routes `deepseek-official` and `deepseek-account` are refused by name too.

<a id="compatibility"></a>
## Compatibility

**Harness baseline.** Built and tested against harness `0.3.0-rc.4` and `@deepseek-ai/cordis` `4.2.1` (the `devDependencies` pins). Peer and runtime dependencies declare minimums only — harness `>=0.3.0-rc.1`, cordis `>=4.2.0` — so any rc.1-or-newer harness line fits without an exact match. Node `>=24` is required; the harness packages declare no `engines`.

Breaking changes from newer harness lines are absorbed here: `internal/config` passes the fiber as the first argument, fibers keep the resolved document on `effectiveConfig` while `config` stays raw, and the credential check the harness stopped exporting lives in `src/api-key.ts`. Each release notes what it absorbed in the [changelog](CHANGELOG.md). Two archived dsh-lite declarations are optional and used only when present: the model-defaults registration seam and `outputModalities` on model info (always `text`; see [Limitations](#known-limitations-and-deferred-work)).

**Wire library.** The wires come from `@snnh/llm-api` (`>=0.4.5`). Three things are worth knowing:

- **One route, one family.** Each route declares its family and binds its models to it (`LLM_API_FAMILY` in `src/runtime.ts`). A model resolved only through its provider gets a warning since 0.3.1; the family states nothing — the provider states the wire, and each model states its capacities.
- **Request defaults are opt-in.** Profiles here write `apply: true` on every model, so declared defaults travel only when the caller names none, and the caller's value always wins.
- **Failures have names.** `RATE_LIMITED`, `QUOTA_EXHAUSTED`, and `INVALID_TOOL_ARGUMENTS` arrive as codes, so throttling is retried, an exhausted balance is not, and a truncated argument stream gets one fresh attempt. A stream ending without a terminal event reports `error`, turned here into retryable `TRANSPORT`; Anthropic `tool_use`/`tool_result` pairing stays strict, with placeholders for unanswered calls.

<a id="use-this-package"></a>
## Use this package

### When to choose it

Pick this plugin when you want to describe your own endpoints: a regional model API, a self-hosted vLLM or SGLang gateway, a corporate proxy. Pick `dsh-llm-pi-ai` instead when a pi-ai catalog entry already knows the protocols and capabilities. DeepSeek keeps its own channel — `deepseek-official` and `deepseek-account` are reserved, and this adapter isn't a replacement. To reach a DeepSeek-compatible endpoint, use your own route name and declare that endpoint's capabilities. Both adapters can run together; conflicts are skipped with a warning and refused on write (see [Route names](#route-names)).

### Configure provider profiles

The smallest useful profile names an endpoint, its protocol, and its models:

```yaml
- id: llm-service-lite
  name: '@snnh/dsh-llm-service-lite'
  config:
    providers:
      company-gateway:
        interfaceType: openai-chat-completions
        baseURL: https://gateway.example.com/v1
        apiKeyEnv: GATEWAY_API_KEY
        models:
          - id: qwen3-32b
```

Everything else defaults except what a protocol can't invent. A fuller tour, with a self-hosted gateway, Gemini's native wire, Anthropic Messages, and a header-routed Responses proxy:

```yaml
providers:
  deepseek-direct:
    displayName: DeepSeek
    interfaceType: openai-chat-completions
    baseURL: https://api.deepseek.com/v1
    apiKeyEnv: DEEPSEEK_API_KEY
    includeUsage: true
    models:
      - id: deepseek-chat
        contextWindow: 131072
        maxTokens: 8192
      - id: deepseek-reasoner
        contextWindow: 131072
        maxTokens: 65536
        capabilities:
          effort: [low, medium, high]
          thinking: [enabled, disabled]
          reasoningContent: true

  vllm:
    interfaceType: openai-chat-completions
    baseURL: http://127.0.0.1:8000/v1
    extraBody:
      top_k: 40
    maxConcurrent: 1
    models:
      - id: Qwen3-32B
        contextWindow: 32768
        maxTokens: 8192
        capabilities:
          effort: [low, high]
          thinkingStyle: enable_thinking

  gemini:
    interfaceType: google-generative-ai
    baseURL: https://generativelanguage.googleapis.com/v1beta
    apiKeyEnv: GEMINI_API_KEY
    models:
      - id: gemini-4
        contextWindow: 1048576
        maxTokens: 65536
        capabilities:
          modalities: [text, image, video]
          effort: [minimal, low, medium, high, xhigh]
          thinking: [enabled]
          thinkingStyle: adaptive

  claude:
    interfaceType: anthropic-messages
    baseURL: https://api.anthropic.com/v1
    apiKeyEnv: ANTHROPIC_API_KEY
    promptCaching: true
    models:
      - id: claude-sonnet-4-5-20250929
        contextWindow: 200000
        maxTokens: 64000
        capabilities:
          thinking: [enabled, disabled]
          systemPromptUpdate: in-history
          toolUpdate: in-history

  proxy:
    interfaceType: openai-responses
    baseURL: https://proxy.example.com/v1
    headers:
      x-tenant: acme
    streamIdleTimeoutMs: 60000
    models:
      - id: gpt-5
        contextWindow: 400000
        maxTokens: 128000
        capabilities:
          effort: [minimal, low, medium, high]
          thinking: [disabled]
          responsesEncryptedReplay: true
```

| Field | Default | Meaning |
|---|---|---|
| `displayName` | route key | Label in selection surfaces |
| `enabled` | `true` | Whether the route registers |
| `interfaceType` | required | `openai-chat-completions`, `anthropic-messages`, `openai-responses`, `google-generative-ai`, `systemone`, or `openai-decisions` (decision wires are config-only until a decision seam exists) |
| `baseURL` | protocol default | Endpoint for every model on the route |
| `catalog` | none | Official-format provider file (path or parsed content) |
| `apiKeyEnv` | absent | Credential reference resolved per request |
| `apiKey` | absent | Inline credential for imported profiles |
| `headers` | none | Static headers; a named credential still overrides `authorization` |
| `promptCaching` | `false` | Allow cache breakpoints (`anthropic-messages` only) |
| `includeUsage` | `false` | Request streamed usage (`openai-chat-completions` only) |
| `extraBody` | none | Extra top-level request-body fields |
| `maxConcurrent` | `3` | Concurrent requests before queueing |
| `streamIdleTimeoutMs` | `300000` | Longest silence between stream events |
| `retryPolicy` | `normal`, 5 retries | Retry policy run by `dsh-llm-retry` |
| `models` | `[]` | Models this route advertises |
| `defaultContextWindow` | `256000` | Context capacity when a model declares none |
| `defaultMaxTokens` | `65536` | Output capacity when a model declares none |
| `imageRequestMaxBytes` | `20971520` | Base64 image payload per request |
| `imageRequestMaxImages` | `600` | Image occurrences per request |
| `imageOffloadByteQuantum` | `10485760` | Payload removed per offload step |
| `imageOffloadCountQuantum` | `20` | Occurrences removed per offload step |

| Model field | Default | Meaning |
|---|---|---|
| `id` | required | Model id on the wire and in `GenerateOptions.model` |
| `name` | the id | Display name in selection surfaces |
| `contextWindow` | route `defaultContextWindow` | Context capacity in tokens |
| `maxTokens` | route `defaultMaxTokens` | Output capability; also the default request cap on `openai-responses` |
| `capabilities` | none | Declared endpoint capabilities (below) |
| `imagePixelBudget` | source dimensions | Pixel budget (`width × height`), or `low` for the low-detail grid |
| `imageMaxBytes` | 2 MiB | Encoded-byte target for one image |
| `imageTokens` | none | Visual-token accounting for image contexts |
| `defaults` | none | `temperature`, `topP`, `topK`, `maxTokens` used when the caller states none |

**Official catalogs.** `catalog` converts an official provider file (a keyed map of `chat:` entries) into this adapter's vocabulary: API → `interfaceType`, `baseUrl` → `baseURL`, shared headers → route `headers`, and each chat entry → a model with id, name, capacities, modalities, thinking levels, and `samplingParams` → `defaults`. Unsupported fields (`cost`, unmodelled `compat` flags, `inputLimits`, unsupported model types) get one diagnostic line each while the route still serves. Profile fields win over the conversion; an empty or absent `models` list keeps the catalog's models; mixed protocols/endpoints, no chat model, or an unreadable file leaves a diagnostic instead of a half-converted route.

```yaml
providers:
  kimi-coding:
    catalog: /etc/dsh/official/kimi-coding.json
    apiKeyEnv: KIMI_CODING_API_KEY
```

<a id="declare-what-a-model-can-do"></a>
### Declare what a model can do

Capabilities are declarations about the endpoint, not guesses.

- **`effort`** — selectable reasoning levels from the closed seven-level ladder `minimal` … `ultra`. Unknown spellings are refused at write time; a gateway with its own vocabulary can use `extraBody` meanwhile.
- **`thinking`** / **`thinkingStyle`** — accepted modes (`enabled`, `disabled`, `adaptive`) and how the switch is spelled: `thinking` (`thinking: { type: … }`), `fixed` (always thinks), `enable_thinking` (top-level boolean), `effort_only` (level only, no switch), or `adaptive` (Gemini's `thinkingLevel` spelling, which also asks for thought summaries so signed answers and calls return).
- **`reasoningContent`** / **`replayReasoning`** — the endpoint returns reasoning in `reasoning_content`; replay decides whether it's sent back. Absent defers to the model's family, `true` sends it, and a family that rejects follow-ups without it refuses `false`.
- **`tools`** — whether tool declarations may be sent at all. `false` sends no tool list instead of one the endpoint would reject.
- **`modalities`** — `text`, `image`, `video`. Images are read from the attachment provider at the pixel budget, re-encoded to the byte target, and sent inline as base64; already-offloaded occurrences contribute placeholders. Tool-result images work on Messages, Responses, and chat completions; Gemini's native wire refuses them. Over-budget requests fail with `IMAGE_OFFLOAD_REQUIRED` naming how many oldest images to offload. Video travels as the file-handle text every attachment contributes. Routes declaring `image` need the `attachments` provider mounted.
- **`responsesEncryptedReplay`** — ask the Responses wire for `reasoning.encrypted_content`, returned verbatim next turn.
- **`systemPromptUpdate`** (`in-history`) / **`toolUpdate`** (`addition-only`, `in-history`) — opt an Anthropic Messages route into mid-conversation system-prompt reads or tool activation/deactivation, which lets the harness send `tool-addition` and `tool-removal` blocks (with `defer_loading` where deferred). Refused on every other wire.
- **`imageTokens`** — the endpoint's own visual-token accounting: `{ kind: area, per: 750 }` or `{ kind: tiles, tile: 512, base: 85, perTile: 170 }`. Without it, the meter keeps its structural heuristic.

**Family defaults.** `src/model-defaults.ts` is a reviewed table of what mainstream families document: image support, effort ladder and default, switch spelling, and whether reasoning must be replayed. It only fills open fields, so your profile always wins; no sampling parameter is defaulted, since vendors disagree on ranges and the endpoint's own default beats an invented one. Each entry names its source, and only the model owner's platform counts — not a reseller's requirements.

Under that sits the library preset: `build/generate-family-defaults.mjs` reduces `@snnh/llm-api`'s preset into the committed `src/model-defaults.generated.ts` (`pnpm run generate:defaults`; CI fails on drift). It covers models the hand table lacks, with protocol-neutral facts only — context window, output cap, input modalities. So `gemini-4` needs no capacity of its own, though the profile still wins over both layers.

### Request defaults

A model's `defaults` apply only when the request leaves the field unset — a default never overrides an explicit choice. `topK` is refused on `openai-responses` and carried on the other wires. `defaults.maxTokens` is a request default; a model's `maxTokens` is a capacity, and each wire treats the output cap differently:

| Wire | Output cap on the request |
|---|---|
| `openai-chat-completions` | `max_tokens` only when the caller or `defaults.maxTokens` supplies one |
| `anthropic-messages` | Always required: caller → `defaults.maxTokens` → documented family cap |
| `openai-responses` | Always sends `max_output_tokens`: caller → `defaults.maxTokens` → declared capacity |
| `google-generative-ai` | `generationConfig.maxOutputTokens` only when the caller or `defaults.maxTokens` supplies one |

### Runtime changes and discovery

Each operation captures the current provider set. A changed route set — or a route's display name or retry policy — re-registers the same adapter in place, so in-flight requests keep their endpoint and the next request sees the update. `maxConcurrent` is admission-level: changing it updates the existing queue instead of re-registering, and queued requests keep their place. Unserviceable profiles are refused at write time; stored ones stay addressable with a diagnostic rather than taking other routes down.

Discovery answers "which models does this endpoint serve?" for the route being edited. A saved route supplies its stored endpoint, protocol, headers, and credential inside the Host — but only to the endpoint that route declares, so an unsaved edit can't redirect a saved credential; only a one-shot key typed into the draft travels with the query. Listing belongs to `@snnh/llm-api`: OpenAI-compatible endpoints — including the `systemone` and `openai-decisions` wires — at `GET {baseURL}/models` with bearer auth, Anthropic with `x-api-key` and `anthropic-version`, Gemini at its own `GET {baseURL}/models` with `x-goog-api-key` and the `models/` prefix stripped. Results are candidate metadata — nothing is stored until you save. Failures keep their earned code (`AUTH`, `RATE_LIMIT`, `SERVER`, or `DISCOVERY_FAILED`); unsupported protocols are refused as `INVALID_CONFIG` before any request.

<a id="failures-and-recovery"></a>
## Failures and recovery

Every failure carries a stable harness code; conditions sharing an HTTP status stay distinct so recovery acts on meaning, not status:

| Code | Meaning | Retried by default |
|---|---|---|
| `RATE_LIMIT` | Throttled; the provider's requested delay travels with the failure | Yes |
| `QUOTA` | Account balance exhausted | No |
| `INVALID_TOOL_ARGUMENTS` | Streamed arguments never became valid JSON; one fresh sample is worthwhile | Yes |
| `CONTEXT_WINDOW_EXCEEDED` | Prompt longer than the model window; the agent compacts instead of retrying | No |
| `AUTH`, `MISSING_CREDENTIAL` | Credential rejected, or a named reference resolved to nothing | No |
| `TRANSPORT`, `SERVER`, `TIMEOUT`, `EMPTY_RESPONSE` | Call incomplete, endpoint failed, stream stalled past `streamIdleTimeoutMs`, or no content | Yes |
| `MALFORMED_RESPONSE` | Answer unreadable | No |
| `INVALID_REQUEST`, `INVALID_CONFIG`, `UNKNOWN_MODEL`, `UNSUPPORTED_CONTENT`, `UNSUPPORTED_OPTION` | Request, route, model, or content cannot be served | No |
| `IMAGE_OFFLOAD_REQUIRED` | Image payload over budget; the message says how many oldest images to offload | No |
| `ABORTED` | Caller cancelled the call | No |

A route's `retryPolicy` decides what repeats; the default (`normal`, five retries) covers `RATE_LIMIT`, `TRANSPORT`, `SERVER`, `TIMEOUT`, `EMPTY_RESPONSE`, and `INVALID_TOOL_ARGUMENTS`, and a profile can supply its own list. Retries happen at the durable step boundary in `dsh-llm-retry`, not here, so each attempt asks the endpoint afresh. Discovery adds `DISCOVERY_FAILED` for unreadable listings; the harness's code catalogue is the full list, and this adapter raises only these.

<a id="prefix-reuse"></a>
## Prefix reuse

With a prefix cache, the harness splits usage into `inputTokens` (read in full) and `cacheReadTokens` (served from cache). A cache only answers text it has seen, so the most a turn can reuse is the **previous** turn's prompt on the same route and model: the **reuse rate** is `cacheReadTokens(n) / prompt(n-1)`, while the **share** of the current prompt is `cacheReadTokens(n) / prompt(n)`. A long turn reusing a short prefix has a high rate but a small share.

```ts
import { REUSE_SERVICE } from '@snnh/dsh-llm-service-lite'

const reuse = ctx.get(REUSE_SERVICE)          // provided by the instance that mounted a route
reuse.of('deepseek-direct')                   // one route, folded across its models
reuse.of('deepseek-direct', 'deepseek-chat')  // one model
reuse.snapshot()                              // every route, then every model, sorted
```

A snapshot reports `turns`, `promptTokens`, `cachedTokens`, `freshTokens`, `reusableTokens`, `rate`/`lastRate`, `difference` (what came back minus what could have; negative when part of the previous prefix went unused, positive when a longer shared prefix answered), and `share`/`lastShare`. The first turn states no rate — a cache warmed by another session can still give it a share, and treating that as a rate would invent the denominator. Turns are counted in recording order, not per conversation (the seam has no session identity), so interleaved conversations share the previous-prompt slot, and a longer prefix warmed elsewhere can push the rate above 1. Every streamed turn is counted and exposed as `adapter.reuse`, keyed by route name so one ledger describes the process.

<a id="understand-the-implementation"></a>
## How it works

Three rules shape the package: **a profile is the whole truth** (nothing is inferred from an installed catalog), **a declared capability is a promise** (the request path sends only what the profile declares), and **a failure is classified where it happens** (the wire library judges HTTP status and error body; this plugin translates that into harness vocabulary).

| File | Role |
|---|---|
| `src/index.ts` | Plugin: profiles, routes, directory, discovery |
| `src/client/*` | Browser half: Models seats, Plugins page, editor, bundle entry |
| `src/config.ts` / `src/profiles.ts` | Schema, vocabulary, validation, materialized route facts |
| `src/model-defaults.ts` / `.generated.ts` | Reviewed family table + generated library preset |
| `src/official-catalog.ts` / `src/models.ts` | Official file conversion; seam model projection |
| `src/adapter.ts` / `src/runtime.ts` | Per-route snapshot, admission, watchdog, dispatch; library config |
| `src/request.ts` / `src/stream.ts` | History to request messages; events to harness chunks |
| `src/reuse.ts` / `src/images.ts` | Prefix reuse ledger; image projection and token pricing |
| `src/replay.ts` / `src/failure.ts` | Replay metadata; harness failure codes |
| `src/limiter.ts` / `src/discovery.ts` / `src/api-key.ts` | Admission queue; endpoint interrogation; credential check |

A mount with no profiles registers nothing, which is why the base bundle can mount it dormant. Every mounted route appears in the configurable-provider directory, including disabled or unserviceable ones, so settings surfaces can repair them by name; a profile skipped for an owned route name stays out.

The wires belong to `@snnh/llm-api`; this plugin owns the seam around them:

- **Route facts** (`src/runtime.ts`): protocol, endpoint, credential, headers, caching, `extraBody`, model catalog, and family output cap become one library config. Models a profile omits are declared on demand, so an endpoint described only by family defaults serves the ids a session names.
- **Requests** (`src/request.ts`): durable blocks become library messages, with session-log repair — placeholders for unanswered calls, orphan results dropped, repeated call ids collapsed or re-keyed, repeated results trimmed, unparseable arguments becoming `{}`. Leading system turns become the system prompt; later `system`/`developer` turns stay in place, with tool additions/removals as `toolChanges`.
- **Reasoning and signatures** (`src/replay.ts`): reasoning is replayed only to the provider that produced it. Signed thinking travels with its signature from adapter-private metadata; a Messages turn whose signatures are gone sends no reasoning rather than risking a 400. Gemini thought signatures and call ids ride the same envelope.
- **Streams** (`src/stream.ts`): rebuild block identity, ordering, and closure; split cached prompt tokens out of totals on the two OpenAI wires while leaving the Messages wire's separate report alone. A refusal is a completed turn, a cut-off stream is retryable `TRANSPORT`, and an empty clean stream is `EMPTY_RESPONSE`.
- **Failure** (`src/failure.ts`): translates status, code, and message where the vocabularies disagree — the library folds rate limits into `QUOTA`, while the harness keeps `RATE_LIMIT` retryable and `QUOTA` terminal, and needs `CONTEXT_WINDOW_EXCEEDED` before compaction runs.

<a id="further-exploration"></a>
### Further reading

- [LLM streaming subsystem](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/llm-streaming.md) — message and block types, assembled request, adapter contract.
- [Providers guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.md) — provider configuration on shipped profiles.
- [OpenWebCode](https://github.com/snnh/openwebcode) — the provider-profile model this adapter follows.

<a id="model-experience"></a>
## Model experience

The configuration UI and Models seats are operator-only: they edit Host config and add no model-visible prompt, tool, or context.

| | Request | Response |
|---|---|---|
| **What the model sees** | The conversation as assembled: system prompt first, turns in order, tool schemas, each result attached to its call; plus `extraBody` and any declared effort/thinking switch | Content deltas as text blocks, thinking as reasoning blocks, signatures kept as replay metadata, tool fragments as calls; stop reasons mapped to harness vocabulary |
| **Token effect** | No adapter-authored system prompt; only deterministic text — missing-result placeholder, offloaded-image placeholder, `[context trimmed]`. Output caps follow the wire table above | Usage reported when the endpoint sends it; `inputTokens` excludes cache hits, reported separately as `cacheReadTokens` |
| **KV cache effect** | Translation is deterministic, so identical history yields identical bytes. `promptCaching` marks system prompt, last tool declaration, and last message; otherwise no cache marks | Replayed reasoning is byte-identical (text, signature, redacted blocks), keeping the prefix stable; no reasoning replay means none is sent |

<a id="known-limitations-and-deferred-work"></a>
## Known limitations

- **Chat protocols + decision configuration.** Responses server-side activity (`server_tool`, `web_search_call`) and Gemini grounding have no harness block and are ignored, not invented; no `store` field is sent. `systemone`/`openai-decisions` routes resolve and configure, but the harness seam only streams chat: decision calls wait for a decision seam, and chat calls to those routes are refused.
- **No generated images.** `capabilities.imageOutput` is gone; every route declares text output. Input images and visual-token pricing still work.
- **Configuration surfaces.** The UI seats and Plugins page cover the common fields; fields the editor does not render stay editable only in the profile's `cordis.patch.yml` (see [Mount](#mount)).
- **Video arrives as a file.** The harness has no video content block, so declared `video` travels as the shared file-handle text, even though Gemini's wire has a video part.
- **No adapter-side retries.** One attempt per call; `dsh-llm-retry` retries at the durable step boundary and re-derives the request.
- **Replay metadata is adapter-private.** One envelope per response stores provider values by emitted block index (signatures, redacted payloads, reasoning items, Gemini signatures/call ids). Version 2 writes them; version-1 envelopes still replay reasoning. Only this adapter writes and reads it, and only for the producing provider/model/schema.
- **Mid-history changes are the endpoint's contract.** `system`-role history messages for `systemPromptUpdate`/`toolUpdate` are carried where the session put them, with the needed beta header; what they may contain is the endpoint's rule, and an impossible block is refused as `UNSUPPORTED_CONTENT`.
- **Prefix reuse counts recorded turns, not conversations.** Without session identity, interleaved conversations share the previous-turn slot; serial use is the case the figures describe.
- **No streaming usage without a report.** Endpoints that never send usage leave accounting to the harness estimator.

<a id="dev-note"></a>
### Dev note

The two coexist deliberately: the catalog route is the shortest path to a known provider, and this one is the honest path to any endpoint that isn't.

<a id="development"></a>
## Development

```sh
pnpm install               # install the published harness peers
pnpm run typecheck         # tsc -b: src -> lib/types
pnpm run typecheck:tests   # tsconfig.test.json: src + tests, no emit
pnpm run check             # typecheck, typecheck:tests, and tests
pnpm test                  # vitest, tests/**/*.spec.ts
pnpm run generate:defaults # rewrite the family table from the library preset
pnpm run build             # clean, typecheck, host bundle, browser bundle
```

`tsconfig.test.json` typechecks the specs the shipped `tsconfig.json` excludes; CI runs `pnpm run check`, the family-table drift check, and the build on Node 24. The package is plain ESM and bundles only its own code — every harness package stays external because the loading profile owns the runtime copy. `build/client-bundle.mjs` wraps the browser half into the client module system's factory format (`lib/client.js`, the `./client` export), leaving React and shared UI to the page's frozen module table.

`cordis.patch.yml` is the bundle layer mounting the plugin row, `package.json`'s `dsh.bundle.patch` points at it, and `locale/*.json` plus `icon.svg` are display resources read without loading plugin code. `tests/declaration.spec.ts` ties them together, so keep `exports` and `files` covering any new asset.

## License

[MITNC-1.0 (MIT + NO CLAUDE)](LICENSE) © [snnh](https://github.com/snnh). It is a source-available license, not OSI-approved open source: MIT-style terms for everyone except Anthropic, PBC and its affiliates. The upstream [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) interfaces this plugin targets remain under their own MIT license.
