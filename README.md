# @snnh/dsh-llm-service-lite

English | [中文](README.zh.md)

> **Community plugin.** Maintained by [snnh](https://github.com/snnh). It is not
> an official DeepSeek package: DeepSeek neither publishes nor supports it, and
> issues belong in this repository.

## Summary

`@snnh/dsh-llm-service-lite` adapts third-party model endpoints: one route per
configured provider profile, answered over the four wires
[`@snnh/llm-api`](https://www.npmjs.com/package/@snnh/llm-api) implements — the
OpenAI-compatible chat-completions wire, the Anthropic Messages protocol, the
OpenAI Responses API, and Gemini's native `generateContent` — so no provider SDK
and no installed catalog sits in the request path. The library owns request
bodies, authentication, retries, server-sent-event framing, error
classification, and model listing; this plugin owns what the harness seam asks of
an adapter and what a durable session needs around a call. A profile is
self-contained — wire protocol, endpoint, credential reference, request-body
extras, concurrency, image input, and the models served — so a gateway, a
national API, and a corporate proxy reach one code path. The
shape ports OpenWebCode's model-provider layer onto the harness seam: one
document describes every provider, and the route set follows it live.

## Table of Contents

- [Install](#install)
- [Mount](#mount)
- [Route names](#route-names)
- [Compatibility](#compatibility)
- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)
- [Development](#development)

-----

## Install

A harness loads plugins from a profile's own installation, so this package is
installed into a profile rather than into the harness itself:

```sh
# From the published package:
dsh plugin --profile web add @snnh/dsh-llm-service-lite

# Or straight from this repository. pnpm builds the checkout while installing,
# which the profile must allow first: run the command, add the exact key pnpm
# printed under `allowBuilds` in <profile>/pnpm-workspace.yaml, and re-run it.
dsh plugin --profile web add github:snnh/dsh-llm-service-lite
```

The protocol wires are not implemented here: they come from
[`@snnh/llm-api`](https://www.npmjs.com/package/@snnh/llm-api), a regular
registry dependency of this package, installed with it and needing no build step
of its own. A deployment that wants a newer wire upgrades that one dependency —
the wires are its code, and this plugin reaches them through a range rather than
a copy.

## Mount

The package declares itself a bundle (`dsh.bundle.patch`), so the install above
also mounts its `llm-service-lite` row: one command installs and mounts, and no
hand-written entry is needed. The mount is dormant — no route exists until a
profile declares one.

Two surfaces edit the same document. In the web UI, open **Plugins**, select
this bundle, open its `llm-service-lite` row, and choose **Configure**: the
page lists every provider, adds and removes profiles, edits the endpoint,
protocol, capabilities and model catalog, stores an API key through the
harness credential service, and asks an endpoint which models it serves. The
same document can be edited by hand in the profile's own `cordis.patch.yml`
(`$DSH_HOME/profiles/<profile>/cordis.patch.yml`; **Settings → Open
configuration file** in the web UI opens it). Add the `providers` dictionary
described under [Configure provider profiles](#configure-provider-profiles) to
the `llm-service-lite` row's `config`. The profile patch is applied after every
bundle layer, so that entry's `config` replaces the row's empty default; the
same entry also mounts the plugin in a composition that declares no bundle
layer, because it names the module to load:

```yaml
- id: llm-service-lite
  name: '@snnh/dsh-llm-service-lite'
  config:
    providers:
      # ... provider profiles, one per endpoint
```

After the install, refresh the Web page once: the browser half is served by
the client module system, so the new page appears on the **Plugins** screen the
next time the shell boots. It lives on the bundle's page and on its
`llm-service-lite` row, where that row's **Configure** control opens it.

The plugin fills the **Models** page's adapter-family extension seats while the
Host serves its settings namespace: every `llm-service-lite` provider card gets
the plugin's own editor, and the section footer gets the same add-provider
builder. The builder asks for a preset, route, protocol, endpoint, optional key,
and runs a connection test before writing; the editor covers protocol, endpoint,
credential, request behavior, a connection test, and the model catalog. The
catalog is a filterable list with one expanded model editor; effort levels and
thinking modes are localized toggles, and **Fill capabilities** applies the
documented family defaults to fields a model left open. `extraBody` sits behind
an advanced disclosure and blocks a save when its JSON is malformed. The plugin's
page on the **Plugins** screen edits the same row `config`. Hand-written fields it does not
render (`headers`, `imageTokens`, `imagePixelBudget`, `imageMaxBytes`, `catalog`,
`retryPolicy`, and the per-model `defaults`) are preserved by every save and
remain editable in the patch.

Credentials are named, not inlined, in a managed profile: set `apiKeyEnv` to the
reference (`DEEPSEEK_API_KEY`, say) and store the secret through the harness
credential service, export it in the launching environment, or keep it in the
harness home's `.env`. The reference is resolved on every request, and a named
reference that resolves to nothing fails the request with `MISSING_CREDENTIAL`
instead of sending it unauthenticated. A profile imported verbatim from OWCode
may keep its inline `apiKey`; it is judged by the same rule before it reaches a
header — surrounding whitespace is trimmed, and a blank or non-header value is
refused with `INVALID_CREDENTIAL` naming the setting instead of sending the
request unauthenticated.

Mount it exactly once. When a composition already carries an `llm-service-lite`
row (the archived [dsh-lite](https://github.com/snnh/dsh-lite) fork's `dsh-base`
bundle shipped one), that row already reaches this package: install without
activating it as a bundle — `dsh plugin --profile web add -D
@snnh/dsh-llm-service-lite` — and configure the existing row. Keep exactly one
layer for the row: a later layer's same-id insert replaces the earlier row and
its **whole `config`** — patch layers never deep-merge — so a second row
silently discards what the first configured; it does not mount a second
instance.

## Route names

Route names must be unique across the adapters mounted in one composition. On
stock upstream profiles the shipped `llm-pi-ai` catalog already declares common
provider names (`deepseek`, `openai`, `anthropic`, and similar), so prefer a
distinct route id that names the endpoint itself — `deepseek-direct`,
`company-gateway` — rather than a name an installed catalog may own. A profile
whose route name another adapter already owns is skipped with one warning naming
the owner instead of failing the mount, the rest of the profiles register, and a
newly written profile that claims such a name is refused where it is written;
renaming its route is the repair. The plugin also refuses, by name, the routes
the first-party DeepSeek channel owns; see [Use this package](#use-this-package).

## Compatibility

### The harness baseline

This package drives the public seam of `@deepseek-ai/dsh-llm` and the
`@deepseek-ai/cordis` service layer, so it runs against a published harness
rather than a checkout: its peers are the harness packages, and the profile
that loads it already owns the copies the runtime uses. The development
baseline is harness `0.3.0-rc.4` with `@deepseek-ai/cordis` `4.2.1` — the
`devDependencies` pin that line and the test suite runs against it. Every
`peerDependencies` (and runtime dependency) entry states only a minimum bound
(`>=`) at the harness `0.3.0-rc.1` line with `@deepseek-ai/cordis` `4.2.0`, so a
profile on rc.1 or any newer line satisfies it without an exact match. It
requires Node 24: this package and `@snnh/llm-api` both
declare `engines: >=24`, while the harness packages declare no `engines` of
their own.

Breaking changes the harness lines brought are absorbed here rather than
described twice: the `internal/config` candidate hook receives the fiber it validates as
its first argument instead of binding it as `this`, a fiber keeps the resolved
document on `effectiveConfig` while `config` stays the raw input, and the
credential check the harness stopped exporting lives in `src/api-key.ts`. Each
release that moves the baseline lists what it absorbed — see the
[changelog](CHANGELOG.md).

Two declarations of the archived [dsh-lite](https://github.com/snnh/dsh-lite)
fork are used when the running harness carries them and skipped when it does
not: the model-defaults registration seam a configuration surface asks for
declared model ids, and the `outputModalities` field on a model's info. The
`outputModalities` field states text for every route, because a generated image
is not something this adapter can carry (see
[Known Limitations](#known-limitations-and-deferred-work)).

### The wire library

The wires come from `@snnh/llm-api` on the registry (`>=0.4.3`). Three things
the library states are worth knowing here:

- **A family groups models, and a route is one.** Each route declares the single
  family it is and binds its models to it (`LLM_API_FAMILY` in `src/runtime.ts`).
  A model that resolves through its provider alone is only a warning since
  0.3.1, and the family states nothing — the provider states the wire, and each
  model states its capacities.
- **Request defaults are opt-in.** The library sends only what a caller states
  unless a model asks for its declared defaults to fill the gaps, which is what
  a profile's `defaults` mean here: `apply: true` is written on every model, so
  a declared temperature still travels when a caller names none, and a caller's
  own value still wins.
- **Failures are named, not guessed.** `RATE_LIMITED`, `QUOTA_EXHAUSTED` and
  `INVALID_TOOL_ARGUMENTS` arrive as codes, so a throttled route is repeated, an
  exhausted balance is not, and a truncated argument stream gets its one retry
  in the harness's own vocabulary. A stream truncated without a terminal event
  reports `error` on every wire, which this plugin turns into a retryable
  `TRANSPORT`, and Anthropic `tool_use`/`tool_result` pairing stays strict — the
  history built here answers every call whose result never arrived.

<a id="use-this-package"></a>
## Use this package

Mount this plugin when a deployment wants to describe its model providers itself instead of naming providers an installed catalog already knows. The `providers` dictionary is the whole configuration surface: each key is the provider route a request selects with `GenerateOptions.provider`, and the value is everything that endpoint needs.

### When to choose it

This plugin adapts third-party endpoints and nothing else: every route it registers comes from a profile a deployment wrote, and the first-party DeepSeek channel keeps its own adapter. DeepSeek is that channel by default, so the route names it owns — `deepseek-official` and `deepseek-account`, registered by `@deepseek-ai/dsh-llm-deepseek-api-key` and `@deepseek-ai/dsh-llm-deepseek-account` — are refused here by name, with the owner in the diagnostic, rather than claimed and left to fail plugin loading. DeepSeek itself keeps those modules — this adapter is not a substitute for that channel. Any other route name is free: a deployment that reaches a DeepSeek-compatible endpoint through this adapter names its own route and declares that endpoint's own capabilities. Choose this adapter when the same composition serves several endpoints — a national model API, a self-hosted vLLM or SGLang gateway, and a proxy on the corporate network — and each must be described completely rather than derived from a catalog. Choose `dsh-llm-pi-ai` when a pi-ai catalog entry already supplies the protocols and model capabilities. Both adapters can be mounted together: a profile whose route name another adapter already owns is reported and skipped at mount, and a write that claims such a name is refused where it is written (see [Route names](#route-names)).

### Configure provider profiles

The smallest profile that serves anything names an endpoint, its protocol, and
the models a session may ask it for:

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

Everything else has a default, and every field is optional except the ones a
protocol cannot invent. The example below exercises the whole vocabulary: one
route per protocol, a header-routed proxy, request-body extras, prompt caching,
concurrency, and the capability declarations
[below](#declare-what-a-model-can-do).

```yaml
- id: llm-service-lite
  name: '@snnh/dsh-llm-service-lite'
  config:
    providers:
      # A provider reached at its published API, with the key from the seam.
      # (`deepseek-direct`, not `deepseek`: the stock llm-pi-ai catalog already
      # declares the plain vendor names — see Route names above.)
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
      # A self-hosted gateway: body fields only this server understands.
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
      # An endpoint reached over the Responses API, with encrypted reasoning
      # replay declared.
      openai-direct:
        interfaceType: openai-responses
        baseURL: https://api.openai.com/v1
        apiKeyEnv: OPENAI_API_KEY
        models:
          - id: gpt-5
            contextWindow: 400000
            maxTokens: 128000
            capabilities:
              effort: [minimal, low, medium, high]
              thinking: [disabled]
              responsesEncryptedReplay: true
      # Gemini's native generateContent wire: the model id is scoped by the
      # endpoint, thoughts come back signed, and the effort ladder is the one
      # its thinkingLevel accepts.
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
      # An endpoint reached over the Anthropic Messages protocol, with prompt
      # caching and its thinking modes declared.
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
              # This endpoint reads a later system message as the effective
              # prompt and activates tools inside the conversation.
              systemPromptUpdate: in-history
              toolUpdate: in-history
      # A gateway that routes by header and needs no credential of its own.
      proxy:
        interfaceType: openai-chat-completions
        baseURL: https://proxy.example.com/v1
        headers:
          x-tenant: acme
        streamIdleTimeoutMs: 60000
```

| Field | Default | Meaning |
|---|---|---|
| `displayName` | the route key | Label shown by selection surfaces; the `providers` key stays the route a request selects |
| `enabled` | `true` | Whether the route registers at all |
| `interfaceType` | required | `openai-chat-completions`, `anthropic-messages`, `openai-responses`, or `google-generative-ai`; each selects its own transport |
| `baseURL` | protocol default | Endpoint of every model on the route; the protocol's usual host and version segment apply when omitted |
| `catalog` | none | Official-format model configuration this route starts from: the path of a provider file, or its parsed content |
| `apiKeyEnv` | absent | Credential reference resolved per request through the credential seam |
| `apiKey` | absent | Inline credential, for a profile imported from another tool |
| `headers` | none | Static request headers; a named credential still wins over `authorization` |
| `promptCaching` | `false` | Whether the route may mark cache breakpoints (anthropic-messages only) |
| `includeUsage` | `false` | Whether the request asks for a streamed usage report (chat-completions only) |
| `extraBody` | none | Extra top-level request-body fields the endpoint understands |
| `maxConcurrent` | `3` | Concurrent requests before further calls queue |
| `streamIdleTimeoutMs` | `300000` | Maximum idle interval between two stream events |
| `retryPolicy` | normal, 5 retries | Provider-owned policy executed by `dsh-llm-retry` |
| `models` | `[]` | The models this route advertises, with their capacities and capabilities |
| `defaultContextWindow` | `256000` | Context capacity for a model that declares none |
| `defaultMaxTokens` | `65536` | Output capability for a model that declares none |
| `imageRequestMaxBytes` | `20971520` | Accumulated base64 image payload one request carries |
| `imageRequestMaxImages` | `600` | Image occurrences one request carries |
| `imageOffloadByteQuantum` | `10485760` | Payload removed as one deterministic offload step |
| `imageOffloadCountQuantum` | `20` | Occurrences removed as one deterministic offload step |

Each entry of `models` describes one model the route serves:

| Field | Default | Meaning |
|---|---|---|
| `id` | required | Exact model id sent on the wire and named by `GenerateOptions.model` |
| `name` | the id | Display name shown by selection surfaces |
| `contextWindow` | route `defaultContextWindow` | Context capacity in tokens |
| `maxTokens` | route `defaultMaxTokens` | Output capability the model declares; on `openai-responses` it is also the default request cap |
| `capabilities` | none | Endpoint capabilities declared under [Declare what a model can do](#declare-what-a-model-can-do) |
| `imagePixelBudget` | source dimensions | Pixel budget (`width × height`) each request image is projected into, or `low` for the published low-detail grid |
| `imageMaxBytes` | adapter default (2 MiB) | Encoded-byte target for one request image; the encoder keeps the smallest ladder step when no step fits |
| `imageTokens` | none | Visual-token accounting used to price image-bearing contexts |
| `defaults` | none | Request parameters (`temperature`, `topP`, `topK`, `maxTokens`) the endpoint wants when the caller states none |

### Start from an official configuration file

An official deployment publishes one provider file per provider — an API-keyed map of `chat:` entries. `catalog` converts such a file into this adapter's own vocabulary: the API becomes the route's `interfaceType` (`openai-completions` to `openai-chat-completions`, `openai-responses`, `anthropic-messages`), `baseUrl` becomes `baseURL`, a header set every model shares becomes the route's headers, and each chat entry becomes a model with its id, name, `contextWindow`, `maxTokens`, input modalities, and thinking levels. A model's `samplingParams` become its `defaults`, so an endpoint's own sampling settings arrive as configuration rather than as a caller concern. Fields this adapter has no counterpart for — `cost`, `compat` flags it does not model, `inputLimits`, and model types it does not serve — are reported one line each instead of guessed, and the route still serves. A header set every entry shares becomes the route's `headers`; only header sets that disagree, which one route cannot carry, are reported. The profile's own fields win over the conversion; an absent or empty `models` list keeps the catalog's models; and a file that mixes protocols or endpoints, names no chat model, or cannot be read leaves the route with a diagnostic rather than a half-converted one.

```yaml
providers:
  kimi-coding:
    catalog: /etc/dsh/official/kimi-coding.json
    apiKeyEnv: KIMI_CODING_API_KEY
```

### Declare what a model can do

A model entry's `capabilities` are declarations about the endpoint, never guesses: a capability left out is one this adapter does not claim, and one it declares is honoured or refused by name — never accepted with nothing behind it. `effort` lists the selectable reasoning levels, and its values are wire spellings drawn from this adapter's own seven-level ladder — `minimal` through `ultra` — so a profile names the subset its endpoint escalates through. That vocabulary is closed: a spelling outside it is refused where the profile is written, and a gateway whose own vocabulary differs is configured through `extraBody` until the level is worth publishing for every route. `thinking` lists the accepted thinking modes (`enabled`, `disabled`, `adaptive`). `thinkingStyle` says how the endpoint spells the switch: `thinking: { type: … }`, a top-level `enable_thinking` boolean, `fixed` for a model that always thinks, or `effort_only` — the explicit spelling of an endpoint that takes an effort level and has no switch, which is the same request an omitted style sends. A Gemini model declares `adaptive`: it sends the chosen level as the wire's `thinkingLevel` and asks for thought summaries, which is how a signed answer or call comes back at all. `reasoningContent` declares that the endpoint returns reasoning in `reasoning_content`, which is what lets a later request replay prior thinking. `replayReasoning` decides whether that prior thinking actually travels back: absent defers to the model's family (see below), `true` sends it, and a family whose follow-up turns are rejected without it refuses to be turned off. `tools` declares whether tool declarations may be sent at all: a model that turns them off receives none rather than a list its endpoint would reject. `modalities` names what the endpoint accepts — `text`, `image`, `video`. `image` is carried: a retained occurrence is read from the attachment provider at the model's pixel budget (or its source dimensions), re-encoded to the model's byte target, and sent as an inline base64 content part the wire spells for itself, while an occurrence the session already offloaded contributes its placeholder text instead. A retained image a tool returned travels inside its tool result on the Messages, Responses, and chat-completions wires (the wire library sends it inline by default); the Gemini native wire refuses tool-result images. A route's accumulated request is bounded by `imageRequestMaxBytes`, `imageRequestMaxImages`, `imageOffloadByteQuantum`, and `imageOffloadCountQuantum`; a request over budget fails with `IMAGE_OFFLOAD_REQUIRED` naming how many oldest occurrences to offload rather than dropping an image silently. `video` is accepted and carried as a file: a video occurrence reaches the model as the same handle text every file contributes, and a native part waits for the harness's own video content block. `responsesEncryptedReplay` asks the Responses wire for `reasoning.encrypted_content`, whose item the library hands back verbatim on the next turn. `systemPromptUpdate` and `toolUpdate` declare the two mid-conversation reads a Messages endpoint can be asked for: the latest system message as the complete effective prompt, and a tool change as an activation or deactivation of a tool the declaration list already names. Declaring either is what makes the harness hand this route `tool-addition` and `tool-removal` blocks instead of restating the prompt and the tool list on every turn, and the declarations of the tools it defers then carry `defer_loading`. Both are refused on every wire but the Messages one, which is the only transport here with a mid-history `system` part to read. `imageTokens` declares the endpoint's own visual-token accounting — `{ kind: area, per: 750 }` for a flat pixel grid, or `{ kind: tiles, tile: 512, base: 85, perTile: 170 }` for a base price plus a price per square tile — which is what the token meter reads to price an image-bearing context; a route that declares none keeps the meter's own structural heuristic rather than a number this adapter guessed.

**Family defaults.** A hand-written profile states what its author knows and leaves the rest to the model's family: `src/model-defaults.ts` is a reviewed table of what the mainstream families document — the image input a vision model takes, the effort ladder and the level its own platform applies by default, the switch spelling, and whether prior reasoning must travel back. The table only fills what the profile left open, so a profile field always wins; a family that shows no entry for a model leaves the adapter's own conservative answer in place; and nothing in it defaults a sampling parameter, because vendors disagree about the reachable ranges and the endpoint's own default beats an invented one. Each entry records the vendor documentation it came from, and only the model owner's own platform is ever a source: what a reseller or gateway requires of the same model id is not.

Below that table sits the library's own. `@snnh/llm-api` ships a preset describing the families it is configured with, and `build/generate-family-defaults.mjs` reduces it into `src/model-defaults.generated.ts` — a committed, regenerable table rather than a second copy that drifts; `pnpm run generate:defaults` rewrites it and CI re-runs the generator, failing on any difference. That layer answers only for a model the hand table has no entry for, and carries only protocol-neutral facts — the context window, the output cap, and the accepted input modalities. The preset's thinking knobs stay behind: it spells them for the wire its provider speaks and lists the same model under several, and its effort ladder names levels this adapter's vocabulary does not have.

So a Gemini model needs no capacity of its own: `gemini-4` resolves to the preset's own numbers, which is what the example above states explicitly. A profile always wins over both layers.

A model entry's `defaults` state the request parameters its endpoint wants when the caller states none: `temperature`, `topP`, `topK`, and `maxTokens`. Each is written only where the caller's own request left it unstated, so a default can never override an explicit choice; `topK` is refused on `openai-responses`, which has no top-k field, and carried on the other three; and `defaults.maxTokens` is what a caller that stated no cap receives. A model's own `maxTokens` is a capacity rather than a request default, and the wires treat the output cap differently: `chat-completions` sends `max_tokens` only when the caller, or a declared `defaults.maxTokens`, supplied one, so an endpoint that defaults its own ceiling keeps it; `anthropic-messages` requires the field on every request and takes the caller's value, then `defaults.maxTokens`, then the family's documented cap; `openai-responses` also always sends `max_output_tokens`, because this adapter declares the model's capacity as that route's default cap — the caller's value first, then `defaults.maxTokens`; and `google-generative-ai` states `generationConfig.maxOutputTokens` only when the caller or a declared `defaults.maxTokens` supplied one, the way the chat wire leaves the endpoint's own ceiling alone.

An image request needs the attachment provider mounted (`attachments`); a deployment serving text-only routes never mounts one, and a route that declares `image` without it fails the request before the endpoint sees a partial call.

### Change configuration at runtime

Each operation captures the current provider set. A changed route set — or a route's display name or retry policy, which the registry captures at registration — re-registers the same adapter instance in place, so an in-flight request keeps the endpoint it started with and the next request sees the new one. Concurrency is admission-level rather than registration-level: changing `maxConcurrent` updates the route's existing queue on the next request instead of re-registering it, and requests already queued keep their place. A profile that cannot be served is refused where it is written and, when already stored, kept addressable with its diagnostic instead of taking the other routes down with it; a profile whose route name another adapter owns is reported and skipped at mount (see [Route names](#route-names)) instead of aborting the composition.

### Discover models from endpoints

The plugin answers "which models can this endpoint serve?" for a route a configuration surface is editing or drafting. A configured route supplies its stored endpoint, protocol, headers, and credential inside the Host — but only to the endpoint that route itself declares: a draft naming a different endpoint is interrogated with nothing the route stored, so an unsaved edit cannot redirect a saved credential, and a one-shot key typed into the draft is the only credential such a query carries. The listing itself is `@snnh/llm-api`'s: a throwaway configuration is built from the draft and asked, so an OpenAI-compatible endpoint is read at `GET {baseURL}/models` with bearer auth and an Anthropic Messages endpoint with `x-api-key` and `anthropic-version`, in the shapes that library reads — the standard `data` array and the enriched `models` map. A Gemini route is read the same way, at its own `GET {baseURL}/models` with `x-goog-api-key` and the `models/` prefix stripped from the ids the endpoint lists. The reply is candidate metadata a surface may offer for adoption: nothing is stored, and the profile a user saves decides what a route serves. A failure keeps the harness code the library's answer deserves — `AUTH` for a rejected credential, `RATE_LIMIT` for a throttled one, `SERVER` for an endpoint that failed, `DISCOVERY_FAILED` for a listing that cannot be read — and a protocol this plugin does not serve is refused as `INVALID_CONFIG` before any request is made.

### Failures and recovery

Every failure carries a stable harness code, and conditions a provider reports
with the same HTTP status stay apart — which is what lets a recovery policy act
on the meaning instead of on the status:

- **`RATE_LIMIT`** — the route was throttled. The delay the provider asked for
  travels with the failure, so repeating it later is what it asks for.
- **`QUOTA`** — the account's balance is exhausted; repeating does not fix it.
- **`INVALID_TOOL_ARGUMENTS`** — a tool call's streamed arguments never became
  valid JSON. A fresh sample is worth one more attempt, so this is not a failed
  turn.
- **`CONTEXT_WINDOW_EXCEEDED`** — the request is longer than the model's window,
  which is the code the agent compacts on instead of retrying.
- **`AUTH`**, **`MISSING_CREDENTIAL`** — the credential was rejected, or a named
  reference resolved to nothing. Terminal until the credential changes, and a
  missing one never leaves unauthenticated.
- **`TRANSPORT`**, **`SERVER`**, **`TIMEOUT`**, **`MALFORMED_RESPONSE`**,
  **`EMPTY_RESPONSE`** — the call did not complete, the endpoint failed, the
  stream stayed silent past `streamIdleTimeoutMs`, the answer could not be read,
  or it carried no content at all. A stream that ends without a terminal event is
  `TRANSPORT` rather than a finished turn.
- **`INVALID_REQUEST`**, **`INVALID_CONFIG`**, **`UNKNOWN_MODEL`**,
  **`UNSUPPORTED_CONTENT`**, **`UNSUPPORTED_OPTION`** — the request, the route, the
  model, or the content is something this endpoint cannot answer; terminal until
  one of them changes.
- **`IMAGE_OFFLOAD_REQUIRED`** — the request carries more image payload than the
  route allows; the message names how many oldest occurrences to offload.
- **`ABORTED`** — the caller cancelled the call.

A route's `retryPolicy` decides what is repeated: the default one (`normal`,
five retries) repeats `RATE_LIMIT`, `TRANSPORT`, `SERVER`, `TIMEOUT`,
`EMPTY_RESPONSE`, and `INVALID_TOOL_ARGUMENTS`, and a profile may name its own
list. None of them re-derives the request here — the repetition happens at the
durable step boundary — so a retry always asks the endpoint afresh.

Discovery has a code of its own: `DISCOVERY_FAILED` for a listing that cannot be
read, while a refusal the endpoint actually gave keeps the code it earned
(`AUTH`, `RATE_LIMIT`, `SERVER`). The harness's own catalogue of codes is the
complete list; this adapter raises only the ones above.

### Prefix reuse

An endpoint with a prefix cache reports how much of a turn's prompt it served
from that cache, and the harness carries the split — `inputTokens` read in full,
`cacheReadTokens` served from cache. A cache can only answer for text it has
already seen, so the most a turn can reuse is the prompt the **previous** turn on
the same route and model sent: the reuse rate is `cacheReadTokens(n) /
prompt(n-1)`. The share of the current prompt (`cacheReadTokens(n) / prompt(n)`)
travels beside it, because "how much of the previous prefix came back" and "how
much of this request was free" are different questions — a long turn that reuses
a short prefix has a high rate and a small share.

```ts
import { REUSE_SERVICE } from '@snnh/dsh-llm-service-lite'

const reuse = ctx.get(REUSE_SERVICE)          // provided by whichever instance mounted a route
reuse.of('deepseek-direct')                   // the route, folded across its models
reuse.of('deepseek-direct', 'deepseek-chat')  // one model
reuse.snapshot()                              // every route, then every model, sorted
```

A snapshot states `turns`, `promptTokens`, `cachedTokens`, `freshTokens`,
`reusableTokens` (the preceding prompts the measured turns could have reused),
`rate` and `lastRate` (cumulative and most recent), `difference` — the gap
between what came back and what could have, negative when part of the previous
prefix was not reused and positive when a longer shared prefix answered — then
`share` and `lastShare`.
The first turn of a route and model has no preceding prompt, so it states no
rate: a cache warmed by another session can still give it a share, and treating
that share as a reuse rate would invent the denominator. The ledger counts turns
in the order it records them, not per conversation — the seam carries no session
identity — so two conversations interleaved on one route and model share the
previous-prompt slot (see [Known Limitations](#known-limitations-and-deferred-work)). The reverse happens too
— an endpoint can answer a turn from a longer prefix another session warmed, and
the rate then reads above 1, which is the cache saying the previous turn was not
the longest match it held.

Every turn this adapter streams is counted. The same object is `adapter.reuse`
for a caller that builds the adapter itself, and the figures are keyed by route
name — unique on the harness registry — so one ledger describes the whole
process however many instances mounted routes into it.

<a id="understand-the-implementation"></a>
## Understand the implementation

### Design philosophy

Three rules shape the package. A profile is the whole truth: nothing is inferred from an installed catalog, so an endpoint that is not OpenAI, Anthropic, or DeepSeek is configured, not special-cased. A declared capability is a promise: the request path sends only what the profile declares and never invents a knob. And a failure is classified where it happens: the wire library turns each HTTP status and error body into its own judgement, and this plugin rewrites that judgement into the harness vocabulary — a provider rate limit stays retryable, an exhausted balance is terminal, and an oversized prompt is the code compaction reacts to.

### Source map

| File | Role |
|---|---|
| `src/index.ts` | Plugin: profile resolution, route registration, directory, discovery |
| `src/client/*` | Browser half: the provider-configuration page on the Plugins screen (`plugins.row.config`), its draft controller, validation, and the client bundle entry |
| `src/config.ts` | Configuration schema and the profile vocabulary |
| `src/profiles.ts` | Validation and materialization of profiles into route facts |
| `src/model-defaults.ts` | The reviewed family table: what each mainstream model family documents |
| `src/model-defaults.generated.ts` | The library's own preset, reduced to the facts this adapter carries |
| `src/official-catalog.ts` | Official provider files converted into this adapter's vocabulary |
| `src/models.ts` | Projection of model facts onto the seam's model vocabulary |
| `src/adapter.ts` | The adapter: per-route snapshot, admission, idle watchdog, dispatch |
| `src/runtime.ts` | One `@snnh/llm-api` instance per route, built from the resolved profile |
| `src/request.ts` | Durable history to the library's request vocabulary, pairing repair included |
| `src/stream.ts` | The library's unified events to harness chunks, with token accounting |
| `src/reuse.ts` | Prefix reuse: the per-turn ratio and the running totals other plugins read |
| `src/replay.ts` | Adapter-private replay metadata: signed thinking, encrypted reasoning, and Gemini thought signatures |
| `src/failure.ts` | The library's failures in the harness's stable code vocabulary |
| `src/api-key.ts` | The credential check the harness no longer exports |
| `src/limiter.ts` | Per-route FIFO admission control |
| `src/discovery.ts` | Endpoint interrogation for configuration surfaces, through the library |
| `src/images.ts` | Request-image projection and visual-token pricing through the attachment provider |

### Registration and directory

A mount with no profiles registers nothing: the plugin holds no route until its settings section supplies one, which is why the base bundle can mount it dormant. Every route this instance mounts appears in the configurable-provider directory, including one that is disabled or currently unserviceable, so a settings surface can address and repair it by name. A profile skipped because another mounted adapter already owns its route name stays out of the directory — that name belongs to the other family, and renaming the profile's route is the repair (see [Route names](#route-names)).

### Where the work sits

The wires belong to `@snnh/llm-api`, and this plugin does not restate them. What
it owns is the seam around them:

- **Route facts.** `src/runtime.ts` turns one resolved profile into one library
  configuration: protocol, endpoint, credential, headers, caching mode, extra
  body fields, the model catalog with its capacities and capabilities, and the
  family's documented output cap. A model a profile leaves out is declared on
  demand — the same facts `resolveModel` reports — so an endpoint described only
  by its family defaults serves the ids a session names.
- **Requests.** `src/request.ts` carries the harness's durable blocks into the
  library's message list, and does the repair a session log needs before any
  endpoint reads it: a call nothing answered is answered with a placeholder, an
  orphan result is dropped, a call id repeated inside one turn collapses to its
  first occurrence while an id a later turn reuses gets a distinct outgoing id
  so both calls and their results survive, a repeated result for a call keeps
  its first, and an unparseable argument string becomes `{}`. The leading
  system turn becomes the request's system
  prompt; a later `system` or `developer` turn keeps its position as a system
  message, with tool additions and removals as the library's `toolChanges`
  reference list.
- **Reasoning and signatures.** Prior reasoning is replayed only for the
  provider that produced it. Signed thinking travels with its signature — read
  from adapter-private replay metadata on the assistant message, the one place
  the harness reserves for exactly this — and a Messages turn whose signatures
  are all gone sends no reasoning at all rather than a request the endpoint
  rejects with a 400. Gemini's thought signatures ride the same envelope: an
  answer keeps the signature it was issued with, and a call keeps both its
  signature and the provider's own call id, which the paired result hands back
  so the endpoint can match them.
- **Streams.** `src/stream.ts` rebuilds block identity, ordering, and closure
  from the library's deltas and whole-value events, splits cached prompt tokens
  out of a total that includes them on the two OpenAI wires while leaving the
  Messages wire's separate report alone, and turns the terminal reason into a
  harness finish. A refusal is a completed turn, a cut-off stream is a
  retryable transport failure, and a clean stream with no content is the
  degenerate completion the harness names `EMPTY_RESPONSE`.
- **Failure.** `src/failure.ts` classifies from the facts the library exposes —
  status, code, and message — because the two vocabularies disagree where it
  matters: the library folds a rate limit into `QUOTA`, while the harness keeps
  `RATE_LIMIT` retryable and `QUOTA` terminal; and the library recognises an
  oversized prompt by its own wording, while the harness needs
  `CONTEXT_WINDOW_EXCEEDED` before compaction will run.

## Further Exploration

- [LLM streaming subsystem](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/llm-streaming.md) — the message and block types, the assembled request, and the adapter contract this package implements.
- [Providers guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.md) — how a deployment configures providers on the shipped profiles.
- [OpenWebCode](https://github.com/snnh/openwebcode) — the provider-profile model this adapter follows.

<a id="model-experience"></a>
## Model Experience

The provider-configuration page under **Plugins** is operator-only: it edits Host configuration and contributes no model-visible prompt, tool, or context surface. The model experience described below is unchanged by the page.

### Provider request through the adapter

#### What the model sees

The conversation exactly as the harness assembled it: the system prompt as a leading system message, user and assistant turns in order, tool declarations as function schemas, and each tool result attached to the call it answers. A request adds the endpoint's own `extraBody` fields and, when the model declares how it spells them, the effort level and thinking switch the caller selected.

#### Token effect

The request carries no adapter-authored system-prompt text; the only text this adapter contributes is deterministic — the placeholder for a tool result that never landed, the placeholder an offloaded image occurrence stands in for, and the `[context trimmed]` marker for a Messages assistant turn that cannot otherwise be carried. `max_tokens` travels on a chat-completions request only when the caller stated one or the profile declared `defaults.maxTokens`, so an endpoint that defaults its own ceiling keeps it; the Messages protocol requires an output cap and takes the request's value, then the profile's `defaults`, then the family's documented cap; the Responses wire always sends `max_output_tokens`, because the route declares the model's capacity as that default.

#### KV Cache effect

Nothing in the translation is per-request random: the same history produces the same request bytes, so provider-side prefix caching keeps working across turns. A route marked `promptCaching` is handed to the library as explicit caching, which marks the system prompt, the last tool declaration, and the last message; otherwise the library adds no cache marking of its own.

### Provider response

#### What the model sees

Content deltas become text blocks, thinking becomes reasoning blocks, signed thinking and signed answers keep their signatures as replay metadata, and tool-call fragments become one call each. The provider's stop reason is mapped onto the harness vocabulary, and a stream that ends without one is a transport failure rather than a completed turn.

#### Token effect

Usage is reported when the endpoint sends it, with cached prompt tokens separated out of the input count exactly as the harness contracts: `inputTokens` excludes what the provider served from cache, which is reported as `cacheReadTokens`.

#### KV Cache effect

Replayed reasoning is byte-identical to what the provider returned — text, signature, and redacted blocks — so a route that echoes reasoning back keeps its cache prefix stable; a route that does not declare reasoning replay sends none at all rather than a paraphrase.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Four protocols, four wires.** The library carries each protocol's own features; some of them never reach the session. The Responses API's server-side tool activity (`server_tool`, `web_search_call`) has no harness block, so it is ignored rather than invented, and no `store` field is sent, so a deployment keeps provider-side state out of the request path. Gemini's own server-side grounding behaves the same way: there is no block for it, so it is not invented.
- **Generated images are not carried.** A model that answers with pictures is outside what the library's event stream models, so `capabilities.imageOutput` is gone: every route states text output, and a session that needs generated images reaches a route whose adapter declares them. Input images, their projection, and visual-token pricing are unaffected.
- **Configuration lives on the Models page seats, the plugin page, or in the patch.** The plugin fills the Models page's adapter-family extension seats and the bundle's page under **Plugins**; the profile's `cordis.patch.yml` remains the surface for hand-written fields the editors do not render (see [Mount](#mount)).
- **Video input arrives as a file, not as moving pictures.** A declared `video` input is carried as the file handle every attachment contributes, because the harness has no video content block yet — the Gemini wire has a video part, but nothing in a session can reach it as one. `image` input is carried, and so is the token accounting a profile declares through `imageTokens`; a route that declares none keeps the meter's structural heuristic, and no adapter-authored handle text travels beside the bytes, so a priced occurrence counts the visual tokens the endpoint charges and nothing this adapter invented.
- **No adapter-side retries.** The library is configured with one attempt per call, so the provider's retry policy is executed by `dsh-llm-retry` at the durable step boundary, and a retry re-derives the whole request.
- **Replay metadata is adapter-private.** One envelope per response carries each block's provider value under its emitted block index: a reasoning block's signature, redacted payload, or reasoning item; a Gemini answer's thought signature; and a Gemini call's signature and provider id. Version 2 writes those; a version-1 envelope, written before thought signatures existed, still replays its reasoning. It is written only by this adapter, read only back into the provider that produced it, and ignored when another adapter, another model, or an older schema wrote it.
- **Mid-history changes are the endpoint's own contract.** A route that declared `systemPromptUpdate` or `toolUpdate` receives them as `system`-role history messages, which `@snnh/llm-api` carries in the position the session put them and gates behind the beta header that part needs on its own. Nothing is moved or dropped: what such a message may contain and between which turns it is accepted stay the endpoint's rules, and a block a system role cannot carry at all is refused before the request leaves as `UNSUPPORTED_CONTENT`.
- **Prefix reuse counts recorded turns, not conversations.** The adapter is handed no session identity, so a turn is measured against the previous turn *recorded* for the same route and model. Two conversations interleaved on one route and model therefore share that slot: the later one is measured against whichever turn was recorded last, and its rate can read above 1 when that turn was shorter. Serial use — one conversation per route and model at a time — is the case the figures describe.
- **No streaming usage in the absence of a report.** An endpoint that never sends a usage chunk leaves token accounting to the harness's estimator.

<a id="dev-note"></a>
### Dev Note

The two coexist deliberately: the catalog route is the shortest path to a known provider, this one the honest path to any endpoint that is not.

<a id="development"></a>
## Development

```sh
pnpm install              # installs the published harness peers
pnpm run typecheck        # tsc -b: src -> lib/types
pnpm run typecheck:tests  # tsconfig.test.json: src + tests, no emit
pnpm run check            # typecheck, typecheck:tests, and the test suite
pnpm test                 # vitest, tests/**/*.spec.ts
pnpm run generate:defaults # rewrite the family table from the library's preset
pnpm run build            # clean, typecheck, host bundle, then the browser bundle
```

`tsconfig.test.json` typechecks the specs, which the shipping `tsconfig.json`
does not include; CI runs `pnpm run check`, the family-table drift check, and the
build on Node 24. The package is
plain ESM and bundles only its own code: every harness package stays external,
because the profile that loads the plugin owns the single runtime copy of them.
`build/client-bundle.mjs` wraps the emitted browser half into the client module
system's factory format (`lib/client.js`, the target of the `./client` export),
leaving React and the shared UI packages to the page's frozen module table.

Beyond the runtime entry, the package carries its own declarations:
`cordis.patch.yml` is the bundle layer that mounts the plugin row,
`package.json`'s `dsh.bundle.patch` points at it, and `locale/*.json` plus
`icon.svg` are the display resources a plugin inventory reads without loading
the plugin. `tests/declaration.spec.ts` holds the three together, so keep
`exports` and `files` covering every added asset.

## License

MIT. The harness interfaces this plugin implements are
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (also MIT);
the plugin itself is community code maintained by
[snnh](https://github.com/snnh).
