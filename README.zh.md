# @snnh/dsh-llm-service-lite

[English](README.md) | 中文 · [![npm](https://img.shields.io/npm/v/@snnh/dsh-llm-service-lite?style=flat-square)](https://www.npmjs.com/package/@snnh/dsh-llm-service-lite) [![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

> **社区插件，不是 DeepSeek 官方包。** 由 [snnh](https://github.com/snnh) 维护。DeepSeek 既不发布也不支持它；遇到问题请提到本仓库。

## 它解决什么

`@snnh/dsh-llm-service-lite` 让 DeepSeek Harness 能直接接入第三方模型端点，不必先有一份内置目录。把端点的协议、地址、凭据、请求微调以及要服务的模型写进一条自包含的档案（profile），插件就把它变成一条可用的路由。

真正和 HTTP 打交道的是 [`@snnh/llm-api`](https://www.npmjs.com/package/@snnh/llm-api)：请求体、认证、重试、SSE 分帧、错误分类和模型列表都由它负责。本插件负责外围那道缝——harness 对适配器的要求，以及持久会话跨轮次需要的细节。自建的 vLLM、国产模型 API、公司代理，走的都是同一条路。

- **一条档案，一条路由。** 线协议、端点、凭据、并发、图片设置和模型目录放在一起。
- **四条对话线，两条决策线。** 支持 OpenAI 兼容的 chat-completions、Anthropic Messages、OpenAI Responses、Gemini `generateContent`，另外可配置 `systemone` 与 `openai-decisions`。
- **声明即承诺。** 你写下的能力要么被兑现，要么按名拒绝，绝不会"接受了却什么也没做"。
- **给人用的界面。** 在 Models 与 Plugins 页面里编辑模型、发现模型，一键补齐推荐配置。

## 目录

[安装](#install) · [挂载](#mount) · [路由名](#route-names) · [兼容性](#compatibility) · [使用本包](#use-this-package) · [失败与恢复](#failures-and-recovery) · [前缀复用](#prefix-reuse) · [实现方式](#understand-the-implementation) · [模型体验](#model-experience) · [已知限制](#known-limitations-and-deferred-work) · [开发](#development)

---

<a id="install"></a>
## 安装

harness 从每个 profile 自己的安装目录加载插件，所以本包装进 profile，而不是 harness 本体：

```sh
# 从已发布的包安装：
dsh plugin --profile web add @snnh/dsh-llm-service-lite

# 或从本仓库安装。pnpm 会在安装时构建这份检出，所以先跑一次命令，把打印出的
# 键加进 <profile>/pnpm-workspace.yaml 的 `allowBuilds`，然后再跑一次：
dsh plugin --profile web add github:snnh/dsh-llm-service-lite
```

线协议来自 `@snnh/llm-api`，它是本包的普通 registry 依赖，随包安装，自身不需要构建步骤。想用更新的线协议，升级那一个依赖即可。

<a id="mount"></a>
## 挂载

本包同时声明自己是 bundle（`dsh.bundle.patch`），所以上面的安装会一并挂载 `llm-service-lite` 行。它在 profile 声明服务商之前保持休眠，不注册任何路由。

同一份配置有两个编辑面：

- **Web UI：** 打开 **Plugins**，选中本 bundle，进入 `llm-service-lite` 行，点 **Configure**。
- **手写：** 编辑 `$DSH_HOME/profiles/<profile>/cordis.patch.yml`（**Settings → Open configuration file** 会打开它），在该行的 `config` 下写 `providers`：

```yaml
- id: llm-service-lite
  name: '@snnh/dsh-llm-service-lite'
  config:
    providers:
      # 每个端点一条档案
```

安装后刷新一次 Web 页面；浏览器半区由客户端模块系统提供，会在 shell 下次启动时加载。

界面不只是一张表单。插件会填充 **Models** 页的适配器家族席位，每张 `llm-service-lite` 服务商卡片都有自己的编辑器，页面底部还有配套的添加服务商构建器（预设、路由、协议、端点、可选密钥、连接测试）。模型目录可以筛选；展开模型就能编辑容量与能力，也可以只给这个模型采用推荐配置，或给全部模型一起采用——推荐面板会先列出文档化的值。`extraBody` 收在 **Advanced** 里，JSON 非法时阻止保存。编辑器不渲染的字段（`headers`、图片预算与 `imageTokens`、`catalog`、`retryPolicy`、`replayReasoning`、`systemPromptUpdate`/`toolUpdate` 以及逐模型的 `defaults`）保存时会原样保留，仍可在 patch 里修改。

托管 profile 里的凭据建议用引用而不是内联值。把 `apiKeyEnv` 设为引用名（例如 `DEEPSEEK_API_KEY`），再通过 harness 凭据服务保存密钥、在启动环境里导出它，或写进 harness home 的 `.env`。引用按请求解析；解析不到值时请求以 `MISSING_CREDENTIAL` 失败，而不是未认证发出。从 OWCode 导入的档案可以保留内联 `apiKey`：首尾空白会被去掉，空白或无法安全放进请求头的值会以 `INVALID_CREDENTIAL` 拒绝，并点名该设置。

只挂载一次。如果现有组合里已经有 `llm-service-lite` 行（已归档的 [dsh-lite](https://github.com/snnh/dsh-lite) 曾带过一行），请以不激活 bundle 的方式安装——`dsh plugin --profile web add -D @snnh/dsh-llm-service-lite`——再配置那行即可。patch 层从不深合并：后一层插入的同 id 行会替换先前的行及其**整个 `config`**，第一行配置过的东西会被静默丢掉。

<a id="route-names"></a>
## 路由名

同一套组合里挂载的适配器之间，路由名必须唯一。上游标准 profile 的 `llm-pi-ai` 已经占了常见厂商名（`deepseek`、`openai`、`anthropic` 等），所以最好取一个能点明端点的 id，比如 `deepseek-direct` 或 `company-gateway`。

如果某个路由名已被别的适配器占用，该档案会被跳过并记录一条点明占用者的警告，其余档案照常注册；新写入的档案若占用被占用的名字，会在写入时被拒绝。改掉路由名就是修复。第一方 DeepSeek 路由 `deepseek-official` 与 `deepseek-account` 也会被按名拒绝。

<a id="compatibility"></a>
## 兼容性

**harness 基线。** 开发与测试基于 harness `0.3.0-rc.4` 和 `@deepseek-ai/cordis` `4.2.1`（即 `devDependencies` 的固定版本）。peer 与运行时依赖只声明最低版本——harness `>=0.3.0-rc.1`、cordis `>=4.2.0`——因此 rc.1 或更新的任意 harness 线都能满足，不需要完全匹配。要求 Node `>=24`；harness 各包自身不声明 `engines`。

新 harness 线带来的破坏性变更都吸收在本仓库里：`internal/config` 把 fiber 作为第一个参数传入，fiber 把解析后的文档放在 `effectiveConfig` 上而 `config` 保持原始入参，harness 不再导出的凭据检查落在 `src/api-key.ts`。每次跟进基线版本，[变更日志](CHANGELOG.md) 会列出吸收了什么。另有两项已归档 dsh-lite 的声明只在使用时被采用：模型默认值注册缝与模型信息上的 `outputModalities`（始终为 `text`，见[已知限制](#known-limitations-and-deferred-work)）。

**线协议库。** 线协议来自 `@snnh/llm-api`（`>=0.4.5`），有三件事值得了解：

- **一条路由就是一个家族。** 每条路由声明自己的家族，并让模型绑定上去（见 `src/runtime.ts` 的 `LLM_API_FAMILY`）。自 0.3.1 起，只靠 provider 解析的模型会收到警告；家族本身不声明什么——线协议在 provider 上，能力在模型上。
- **请求默认值是显式开关。** 这里的档案会在每个模型上写 `apply: true`，因此声明过的默认值只在调用方没给值时下发，调用方自己的值始终优先。
- **失败有名字。** `RATE_LIMITED`、`QUOTA_EXHAUSTED`、`INVALID_TOOL_ARGUMENTS` 都是独立错误码：被限流会重试，余额耗尽不会，参数流被截断会重新采样一次。流没有终态事件就结束时会报 `error`，本插件把它转成可重试的 `TRANSPORT`；Anthropic 的 `tool_use`/`tool_result` 仍严格配对，没等到结果的调用会补上占位结果。

<a id="use-this-package"></a>
## 使用本包

### 什么时候选它

想自己描述模型端点时选本插件：国产模型 API、自建的 vLLM 或 SGLang 网关、公司里的代理。如果 pi-ai 目录已经有对应条目，知道协议与模型能力，选 `dsh-llm-pi-ai` 更省事。DeepSeek 自己仍走官方通道——`deepseek-official` 与 `deepseek-account` 是保留路由，本适配器不是它们替代品；要接入兼容 DeepSeek 的端点，就用自己的路由名，并声明那个端点自己的能力。两个适配器可以同时挂载；名字冲突会警告并跳过，写入时也会拒绝（见[路由名](#route-names)）。

### 配置服务商档案

最小的档案只需要端点、协议和要服务的模型：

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

其余字段都有默认值，协议无法臆造的除外。下面是一份更完整的示例，包含自建网关、Gemini 原生线、Anthropic Messages 与按请求头路由的 Responses 代理：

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

| 字段 | 默认值 | 含义 |
|---|---|---|
| `displayName` | 路由键 | 选择面展示的标签 |
| `enabled` | `true` | 该路由是否注册 |
| `interfaceType` | 必填 | `openai-chat-completions`、`anthropic-messages`、`openai-responses`、`google-generative-ai`、`systemone` 或 `openai-decisions`（两条决策线目前仅支持配置，等待决策 seam） |
| `baseURL` | 协议默认端点 | 该路由所有模型的端点 |
| `catalog` | 无 | 官方格式服务商文件（路径或已解析内容） |
| `apiKeyEnv` | 无 | 按请求解析的凭据引用 |
| `apiKey` | 无 | 内联凭据，供导入的档案使用 |
| `headers` | 无 | 静态请求头；点名凭据时仍会覆盖 `authorization` |
| `promptCaching` | `false` | 是否允许标记缓存断点（仅 `anthropic-messages`） |
| `includeUsage` | `false` | 是否要求流式用量报告（仅 `openai-chat-completions`） |
| `extraBody` | 无 | 其他顶层请求体字段 |
| `maxConcurrent` | `3` | 超过后排队 |
| `streamIdleTimeoutMs` | `300000` | 两次流事件之间允许的最长静默 |
| `retryPolicy` | `normal`，5 次 | 由 `dsh-llm-retry` 执行的重试策略 |
| `models` | `[]` | 该路由声明的模型 |
| `defaultContextWindow` | `256000` | 模型未声明时的上下文容量 |
| `defaultMaxTokens` | `65536` | 模型未声明时的输出能力 |
| `imageRequestMaxBytes` | `20971520` | 单个请求的 base64 图片累计字节 |
| `imageRequestMaxImages` | `600` | 单个请求的图片出现次数 |
| `imageOffloadByteQuantum` | `10485760` | 每次卸载步骤移除的字节 |
| `imageOffloadCountQuantum` | `20` | 每次卸载步骤移除的出现次数 |

| 模型字段 | 默认值 | 含义 |
|---|---|---|
| `id` | 必填 | 线上发送、`GenerateOptions.model` 指定的模型 id |
| `name` | 即 `id` | 选择面展示的名称 |
| `contextWindow` | 路由 `defaultContextWindow` | 上下文容量（token） |
| `maxTokens` | 路由 `defaultMaxTokens` | 输出能力；在 `openai-responses` 上也是默认请求上限 |
| `capabilities` | 无 | 端点能力声明（见下文） |
| `imagePixelBudget` | 源尺寸 | 每张图片投影进的像素预算（`宽 × 高`），或 `low` 表示低细节网格 |
| `imageMaxBytes` | 2 MiB | 单张图片的编码字节目标 |
| `imageTokens` | 无 | 含图片上下文的视觉 token 计价 |
| `defaults` | 无 | 调用方未指定时使用的 `temperature`、`topP`、`topK`、`maxTokens` |

**官方配置文件。** `catalog` 能把官方服务商文件（以 API 为键、条目为 `chat:` 的映射）转成本适配器的词汇：API → `interfaceType`，`baseUrl` → `baseURL`，共用请求头 → 路由 `headers`，每个 chat 条目 → 带 id、名称、容量、模态、思考档位的模型，`samplingParams` → `defaults`。没有对应物的字段（`cost`、未建模的 `compat` 标志、`inputLimits`、不支持的模型类型）逐条给出诊断，路由照常服务。档案自己的字段优先于转换结果；`models` 缺省或为空时保留目录模型；协议或端点混杂、没有 chat 模型、文件无法读取，都只留下诊断，不会变成转了一半的路由。

```yaml
providers:
  kimi-coding:
    catalog: /etc/dsh/official/kimi-coding.json
    apiKeyEnv: KIMI_CODING_API_KEY
```

<a id="declare-what-a-model-can-do"></a>
### 声明模型能做什么

`capabilities` 是对端点的声明，不是猜测。

- **`effort`** —— 可选的推理档位，取值来自闭集七档 `minimal` … `ultra`。表外拼写会在写入时被拒绝；词汇不同的网关可以先用 `extraBody`。
- **`thinking`** / **`thinkingStyle`** —— 接受的思考模式（`enabled`、`disabled`、`adaptive`），以及开关怎么拼写：`thinking`（`thinking: { type: … }`）、`fixed`（始终思考）、`enable_thinking`（顶层布尔值）、`effort_only`（只发档位、没有开关）或 `adaptive`（Gemini 的 `thinkingLevel` 写法，同时请求思考摘要，带签名的答案与调用才回得来）。
- **`reasoningContent`** / **`replayReasoning`** —— 端点会在 `reasoning_content` 里返回思考；后者决定是否把它发回去：缺省交给模型家族，`true` 表示发回，后续轮次缺它就被拒绝的家族不接受 `false`。
- **`tools`** —— 是否允许发送工具声明。设为 `false` 时请求里不带工具列表，而不是带一份端点会拒绝的清单。
- **`modalities`** —— `text`、`image`、`video`。图片按像素预算从附件提供方读取，按字节目标重新编码，以 base64 内联内容块发出；已卸载的图片贡献占位文本。工具结果里的图片在 Messages、Responses 与 chat-completions 上都可用，Gemini 原生线拒绝。超出预算的请求以 `IMAGE_OFFLOAD_REQUIRED` 失败，并说明应卸载最旧的几张图。视频以任何附件都会贡献的文件句柄文本抵达。声明了 `image` 的路由需要挂载 `attachments`。
- **`responsesEncryptedReplay`** —— 让 Responses 线索要 `reasoning.encrypted_content`，下一回合原样交回。
- **`systemPromptUpdate`**（`in-history`） / **`toolUpdate`**（`addition-only`、`in-history`）—— 让 Anthropic Messages 路由支持会话中途读取系统提示或启用/停用工具，harness 因此才会发送 `tool-addition` 与 `tool-removal` 块（被推迟的工具带 `defer_loading`）。其他线协议一律拒绝。
- **`imageTokens`** —— 端点自己的视觉 token 计价：`{ kind: area, per: 750 }` 或 `{ kind: tiles, tile: 512, base: 85, perTile: 170 }`。不声明时，meter 保留自己的结构化启发式。

**家族默认值。** `src/model-defaults.ts` 是一张经过核对的表，记录主流模型家族官方文档里的内容：图片输入、推理档位与默认档、开关拼写，以及是否必须回传既有思考。它只填补留空字段，所以档案永远优先；也不会设置任何采样参数默认值，因为各家范围不同，端点自己的默认比臆造的数值更可靠。每条都记下出处，而且只认模型自家平台，不认中转商的要求。

这张表下面还有库的 preset：`build/generate-family-defaults.mjs` 把 `@snnh/llm-api` 的 preset 约简成提交进仓库的 `src/model-defaults.generated.ts`（`pnpm run generate:defaults` 重写，CI 会在有差异时失败）。它只覆盖手写表没有的模型，也只承载与线协议无关的事实——上下文窗口、输出上限、输入模态。所以 `gemini-4` 不必自己写容量，不过档案仍然优先于这两层。

### 请求默认值

模型的 `defaults` 只在请求没写该字段时生效，永远不会覆盖显式选择。`topK` 在 `openai-responses` 上被拒绝，其余线协议可用。`defaults.maxTokens` 是请求默认值，而模型的 `maxTokens` 是能力；各条线对输出上限的处理不同：

| 线协议 | 请求上的输出上限 |
|---|---|
| `openai-chat-completions` | 仅在调用方或 `defaults.maxTokens` 给出时发送 `max_tokens` |
| `anthropic-messages` | 始终必填：调用方 → `defaults.maxTokens` → 家族文档化的上限 |
| `openai-responses` | 始终发送 `max_output_tokens`：调用方 → `defaults.maxTokens` → 模型声明的容量 |
| `google-generative-ai` | 仅在调用方或 `defaults.maxTokens` 给出时发送 `generationConfig.maxOutputTokens` |

### 运行期修改与模型发现

每次操作都会捕获当前服务商集合。路由集合变化，或某条路由的显示名、重试策略变化时，同一个适配器实例会就地重新注册：进行中的请求保持原端点，下一次请求看到新配置。`maxConcurrent` 属于准入层，修改它只更新现有队列而不重新注册，已经排队的请求保持原位。无法服务的档案在写入时被拒绝；已存下的则保留诊断、仍可按名寻址，不会拖垮其他路由。

模型发现回答"这个端点能提供哪些模型？"。已保存的路由在 Host 内提供自己存下的端点、协议、请求头与凭据——但只发往该路由自己声明的端点，因此未保存的修改无法把已存凭据改投他处；草稿里输入的一次性密钥是这类查询唯一携带的凭据。列表读取由 `@snnh/llm-api` 完成：OpenAI 兼容端点（包括 `systemone` 与 `openai-decisions` 两条决策线）走 `GET {baseURL}/models` + bearer 认证，Anthropic 带 `x-api-key` 与 `anthropic-version`，Gemini 走自己的 `GET {baseURL}/models` + `x-goog-api-key`，并去掉 id 的 `models/` 前缀。返回的只是候选元数据，保存之前不会落盘。失败保留应得的错误码（`AUTH`、`RATE_LIMIT`、`SERVER` 或 `DISCOVERY_FAILED`）；不支持的协议在发请求之前就以 `INVALID_CONFIG` 拒绝。

<a id="failures-and-recovery"></a>
## 失败与恢复

每个失败都带稳定的 harness 错误码；同一个 HTTP 状态下的不同情况会分开，恢复策略才能按语义而不是按状态码行动：

| 错误码 | 含义 | 默认重试 |
|---|---|---|
| `RATE_LIMIT` | 被限流；端点要求的等待时间随失败一起带出 | 是 |
| `QUOTA` | 账户余额耗尽 | 否 |
| `INVALID_TOOL_ARGUMENTS` | 流式工具参数没成为合法 JSON；值得重新采样一次 | 是 |
| `CONTEXT_WINDOW_EXCEEDED` | 提示词超出模型窗口；agent 会压缩而不是重试 | 否 |
| `AUTH`、`MISSING_CREDENTIAL` | 凭据被拒绝，或点名的引用解析不到值 | 否 |
| `TRANSPORT`、`SERVER`、`TIMEOUT`、`EMPTY_RESPONSE` | 调用未完成、端点失败、流静默超过 `streamIdleTimeoutMs`，或没有内容 | 是 |
| `MALFORMED_RESPONSE` | 应答无法读取 | 否 |
| `INVALID_REQUEST`、`INVALID_CONFIG`、`UNKNOWN_MODEL`、`UNSUPPORTED_CONTENT`、`UNSUPPORTED_OPTION` | 请求、路由、模型或内容无法服务 | 否 |
| `IMAGE_OFFLOAD_REQUIRED` | 图片负载超出路由预算；信息里说明要卸载最旧的几张 | 否 |
| `ABORTED` | 调用方取消了调用 | 否 |

路由的 `retryPolicy` 决定哪些码重发；默认策略（`normal`，5 次）覆盖 `RATE_LIMIT`、`TRANSPORT`、`SERVER`、`TIMEOUT`、`EMPTY_RESPONSE` 与 `INVALID_TOOL_ARGUMENTS`，档案也可以给出自己的清单。重试发生在 `dsh-llm-retry` 的持久步骤边界，而不是本适配器里，所以每次重试都会重新向端点发问。模型发现另有 `DISCOVERY_FAILED`；harness 自己的码表才是完整清单，本适配器只抛出以上这些。

<a id="prefix-reuse"></a>
## 前缀复用

端点若带前缀缓存，harness 会把用量拆成 `inputTokens`（完整读取）和 `cacheReadTokens`（缓存命中）。缓存只能回答它见过的文本，所以一轮最多复用**上一轮**在同一路由、同一模型上发出的 prompt：**复用率**是 `cacheReadTokens(n) / prompt(n-1)`，**本轮占比**是 `cacheReadTokens(n) / prompt(n)`。长请求只复用了很短的旧前缀时，复用率高但占比小。

```ts
import { REUSE_SERVICE } from '@snnh/dsh-llm-service-lite'

const reuse = ctx.get(REUSE_SERVICE)          // 由挂载了路由的实例提供
reuse.of('deepseek-direct')                   // 单条路由，跨模型合计
reuse.of('deepseek-direct', 'deepseek-chat')  // 单个模型
reuse.snapshot()                              // 先每路由、再每模型，已排序
```

快照给出 `turns`、`promptTokens`、`cachedTokens`、`freshTokens`、`reusableTokens`、`rate`/`lastRate`、`difference`（回来的减去可回来的：为负说明上一轮前缀有部分未复用，为正说明命中了更长的共享前缀）以及 `share`/`lastShare`。第一轮没有前序 prompt，因此不给复用率——别的会话暖过的缓存仍可能带来占比，但把占比当复用率等于凭空造分母。账本按记录顺序而非会话计数（缝里没有会话身份），所以交错的两个对话共用这个"上一轮"位置；别的会话暖过的更长前缀也会让读数大于 1。每一轮流式请求都会计入，直接构造适配器时通过 `adapter.reuse` 读取，并按路由名归类，一份账本描述整个进程。

<a id="understand-the-implementation"></a>
## 实现方式

三条原则贯穿全包：**档案即全部事实**（不从内置目录推导），**声明即承诺**（请求路径只发送档案声明的内容），**失败在发生处归类**（线协议库判断 HTTP 状态与错误体，本插件把它翻译成 harness 词汇）。

| 文件 | 职责 |
|---|---|
| `src/index.ts` | 插件：档案、路由、目录、模型发现 |
| `src/client/*` | 浏览器半区：Models 席位、Plugins 页面、编辑器与客户端入口 |
| `src/config.ts` / `src/profiles.ts` | schema、词汇表、校验与路由事实物化 |
| `src/model-defaults.ts` / `.generated.ts` | 核对过的家族表与生成的库 preset |
| `src/official-catalog.ts` / `src/models.ts` | 官方文件转换；seam 模型词汇投影 |
| `src/adapter.ts` / `src/runtime.ts` | 按路由快照、准入、看门狗、派发；库配置 |
| `src/request.ts` / `src/stream.ts` | 历史转消息；统一事件转 harness 分块 |
| `src/reuse.ts` / `src/images.ts` | 前缀复用账本；图片投影与 token 计价 |
| `src/replay.ts` / `src/failure.ts` | 回放元数据；harness 失败码翻译 |
| `src/limiter.ts` / `src/discovery.ts` / `src/api-key.ts` | 准入队列；端点问询；凭据检查 |

没有档案的挂载不注册任何路由，所以基础 bundle 可以把它挂成休眠态。每条挂载的路由都会出现在可配置服务商目录里，包括已停用或暂时无法服务的路由，方便配置面按名修复；因路由名被占用而跳过的档案不进入目录。

线协议属于 `@snnh/llm-api`，本插件负责外围：

- **路由事实**（`src/runtime.ts`）：协议、端点、凭据、请求头、缓存、`extraBody`、模型目录与家族输出上限合成一份库配置。档案没列出的模型按需声明，所以只靠家族默认值描述的端点也能服务会话点名的 id。
- **请求**（`src/request.ts`）：持久块转成库消息，并修复会话日志——无人回答的调用补占位结果，孤儿结果丢弃，同一回合重复的调用 id 折叠、后续回合复用的 id 换新，重复结果只留首条，无法解析的参数变成 `{}`。开头的 system 回合成为系统提示，后续 `system`/`developer` 回合原地保留，工具增删作为 `toolChanges`。
- **推理与签名**（`src/replay.ts`）：思考只回放给产生它的服务商。带签名的思考连同签名一起回放，签名来自助手消息上的适配器私有元数据；签名全部丢失的 Messages 回合完全不发思考，避免 400。Gemini 的 thought signature 与调用 id 走同一个信封。
- **流**（`src/stream.ts`）：重建块身份、顺序与关闭；在两条 OpenAI 线上把缓存 token 从总量中拆出，Messages 线保留自己的分项报告。拒答是完成的回合，被截断的流是可重试的 `TRANSPORT`，干净但无内容的流是 `EMPTY_RESPONSE`。
- **失败**（`src/failure.ts`）：按状态、代码与消息翻译两套词汇的分歧——库把限流折进 `QUOTA`，harness 则让 `RATE_LIMIT` 可重试、`QUOTA` 终局；库按措辞识别超长提示词，harness 需要 `CONTEXT_WINDOW_EXCEEDED` 才会压缩。

<a id="further-exploration"></a>
### 延伸阅读

- [LLM 流式子系统](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/llm-streaming.zh.md) —— 消息与块类型、组装后的请求、适配器契约。
- [服务商指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.zh.md) —— 在发行 profile 上配置服务商。
- [OpenWebCode](https://github.com/snnh/openwebcode) —— 本适配器遵循的服务商档案模型。

<a id="model-experience"></a>
## 模型体验

配置界面与 Models 席位只面向操作者：它们编辑 Host 配置，不会向模型贡献提示词、工具或上下文。

| | 请求 | 响应 |
|---|---|---|
| **模型看到什么** | harness 组装好的对话：系统提示在前、回合按序、工具 schema、每个结果紧邻对应调用；另有 `extraBody` 与声明的档位/思考开关 | 内容增量成为文本块，思考成为推理块，签名留作回放元数据，工具分片拼成调用；停止原因映射为 harness 词汇 |
| **token 影响** | 没有适配器撰写系统提示；只有确定性文本——缺失结果占位、卸载图片占位、`[context trimmed]`。输出上限见上表 | 端点发送时才上报；`inputTokens` 不含缓存命中，后者单独计入 `cacheReadTokens` |
| **KV 缓存影响** | 翻译是确定性的，同一历史产生同样字节。`promptCaching` 会标记系统提示、最后一条工具声明与最后一条消息；否则不加缓存标记 | 回放的思考与服务商返回的字节一致（文本、签名、redacted 块），保持前缀稳定；未声明回放就完全不发思考 |

<a id="known-limitations-and-deferred-work"></a>
## 已知限制

- **对话协议与决策配置。** Responses 的服务端活动（`server_tool`、`web_search_call`）和 Gemini grounding 在 harness 里没有对应块，会被忽略而不是臆造；不发送 `store` 字段。`systemone`/`openai-decisions` 路由可以解析与配置，但 harness 缝目前只有对话流式调用：决策调用等决策 seam，对话调用会被库拒绝。
- **不承载生成图片。** `capabilities.imageOutput` 已移除，所有路由都声明纯文本输出；输入图片与视觉 token 计价不受影响。
- **配置面。** UI 席位与 Plugins 页面覆盖常用字段；编辑器不渲染的字段只能在 profile 的 `cordis.patch.yml` 里修改（见[挂载](#mount)）。
- **视频以文件抵达。** harness 还没有视频内容块，声明的 `video` 以共用的文件句柄文本传输，尽管 Gemini 线上有视频部件。
- **适配器侧不重试。** 每次调用只尝试一次；`dsh-llm-retry` 在持久步骤边界重试，并重新推导整个请求。
- **回放元数据是适配器私有的。** 每个响应一个信封，按块序号保存服务商值（签名、redacted 载荷、reasoning item、Gemini 签名与调用 id）。版本 2 写入这些字段，版本 1 的信封仍能回放思考。只有本适配器写入与读取，且只回放给产生它的服务商/模型/schema。
- **中途变更属于端点自己的契约。** `systemPromptUpdate`/`toolUpdate` 的 `system` 角色历史消息按会话位置原样承载，并补上所需 beta 头；内容限制由端点决定，system 角色承载不了的块以 `UNSUPPORTED_CONTENT` 拒绝。
- **前缀复用计记录顺序，不计会话。** 没有会话身份时，并行的两个对话共用上一轮位置；串行使用才是这些数字描述的情形。
- **没有用量报告就没有流式用量。** 从不发送用量块的服务商，其记账交给 harness 的估算器。

<a id="dev-note"></a>
### 开发备注

两者是刻意共存的：目录路由是通往已知服务商的最短路径，这条路由则是通往任何"非已知"端点的诚实路径。

<a id="development"></a>
## 开发

```sh
pnpm install               # 安装已发布的 harness peer
pnpm run typecheck         # tsc -b：src -> lib/types
pnpm run typecheck:tests   # tsconfig.test.json：src + tests，不产出
pnpm run check             # typecheck、typecheck:tests 与测试
pnpm test                  # vitest，tests/**/*.spec.ts
pnpm run generate:defaults # 从库 preset 重写家族表
pnpm run build             # 清理、类型检查、host 包、浏览器包
```

`tsconfig.test.json` 负责测试文件的类型检查，随包发布的 `tsconfig.json` 不包含它们；CI 在 Node 24 上运行 `pnpm run check`、家族表漂移检查与构建。本包是纯 ESM，只打包自己的代码——harness 各包保持外部依赖，因为加载它的 profile 本就持有唯一的运行时拷贝。`build/client-bundle.mjs` 把浏览器半区包装成客户端模块系统的工厂格式（`lib/client.js`，即 `./client` 导出），React 与共享 UI 包留给页面冻结的模块表。

`cordis.patch.yml` 是挂载插件行的 bundle 层，`package.json` 的 `dsh.bundle.patch` 指向它，`locale/*.json` 与 `icon.svg` 则是不加载插件代码也会被读取的显示资源。`tests/declaration.spec.ts` 把这几样绑在一起，新增资源时记得让 `exports` 与 `files` 覆盖到。

## 许可证

[MITNC-1.0（MIT + NO CLAUDE）](LICENSE) © [snnh](https://github.com/snnh)。这是源码可用（source-available）许可证，不是 OSI 认可的开源许可证：对 Anthropic, PBC 及其关联方以外的所有人提供 MIT 式条款。本插件对接的上游 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 接缝仍遵循其自身的 MIT 许可证。
