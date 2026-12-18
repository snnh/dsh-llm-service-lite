# @snnh/dsh-llm-service-lite

[English](README.md) | 中文

> **社区插件。** 由 [snnh](https://github.com/snnh) 维护。它不是 DeepSeek 官方包：
> DeepSeek 既不发布也不支持它，问题请提到本仓库。

## 概述

`@snnh/dsh-llm-service-lite` 负责适配第三方模型端点：每条已配置的服务商档案一条路由，统一走 [`@snnh/llm-api`](https://www.npmjs.com/package/@snnh/llm-api) 实现的四条线协议——OpenAI 兼容的 chat-completions、Anthropic Messages、OpenAI Responses API，以及 Gemini 原生的 `generateContent`——因此请求路径里既没有服务商 SDK，也没有已安装目录。请求体、认证、重试、SSE 分帧、错误分类与模型列举都由该库负责；本插件负责 harness 服务缝对适配器的要求，以及一次调用周围的持久会话需求。一条档案是自包含的——线协议、端点、凭据引用、请求体附加字段、并发度，以及该端点所服务的模型——因此自建网关、国产模型 API 与公司网络里的代理走同一条代码路径，也不必有人事先认识这个服务商。

## 目录

- [安装](#install)
- [挂载](#mount)
- [路由名](#route-names)
- [兼容性](#compatibility)
- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)
- [开发](#development)

-----

<a id="install"></a>
## 安装

harness 从每个 profile 自己的安装目录加载插件，所以本包装进 profile，而不是装进 harness 本体：

```sh
# 从已发布的包安装：
dsh plugin --profile web add @snnh/dsh-llm-service-lite

# 或直接从本仓库安装。pnpm 会在安装时构建这份检出，因此 profile 要先放行构建：
# 先跑一次命令，把 pnpm 打印出的那个键加进 <profile>/pnpm-workspace.yaml 的
# `allowBuilds`，再跑一次。
dsh plugin --profile web add github:snnh/dsh-llm-service-lite
```

线协议不在本仓库实现，而来自
[`@snnh/llm-api`](https://www.npmjs.com/package/@snnh/llm-api)：它是本包的普通 registry 依赖，
随包一起装上，自身不需要构建步骤。想用更新的线协议，升级那一个依赖即可——四条线是它的代码，
本插件按版本范围取用，而不是内置一份副本。

## 挂载

<a id="mount"></a>

本包同时把自己声明成一个 bundle（`dsh.bundle.patch`）：上面那条安装命令会连同挂载一起完成，
自动插入 `llm-service-lite` 行，不必再手写条目。这样挂载是休眠的——profile 声明第一条档案之前，
本插件不注册任何路由。

同一份文档有两个编辑面。在 Web UI 里打开 **Plugins**，选中本包，进入它的
`llm-service-lite` 行，选 **Configure**：页面会列出所有服务商，可新增/删除档案、编辑端点、
协议、能力与模型目录、通过 harness 凭据服务保存 API 密钥，还能向端点询问它提供哪些模型。
同一份文档也可以手写在该 profile 自己的 `cordis.patch.yml` 里
（`$DSH_HOME/profiles/<profile>/cordis.patch.yml`；Web UI 的 **Settings → Open
configuration file** 会打开它）：把[配置服务商档案](#configure-provider-profiles)
里说的 `providers` 字典写进 `llm-service-lite` 行的 `config`。profile 自身的 patch 在所有
bundle 层之后应用，因此该条目的 `config` 会整体替换那一行的空默认值；同一条目也适用于自己
声明行、不加 bundle 层的 composition，因为它写明了要加载哪个模块：

```yaml
- id: llm-service-lite
  name: '@snnh/dsh-llm-service-lite'
  config:
    providers:
      # ... 每个端点一条服务商档案
```

安装后请刷新一次 Web 页面：浏览器半区由客户端模块系统提供，新页面在 shell 下次启动时出现，
位于本 bundle 的页面与其 `llm-service-lite` 行上——该行的 **Configure** 控件打开它。

本包在 Host 提供自己的设置命名空间期间，填充 **Models** 页的适配器家族扩展席位：每张
`llm-service-lite` 服务商卡片都使用本插件自己的编辑器，页面底部则提供同一套添加服务商构建器。
构建器要求选择预设、路由、协议、端点与可选密钥，并在写入前运行连接测试；编辑器覆盖协议、端点、
凭据、请求行为、连接测试与模型目录。模型目录是可筛选的紧凑列表，只展开一个模型编辑器；推理档位与
思考模式是本地化的胶囊开关，**补全能力**会把已核对的家族默认值填进模型留空的字段。`extraBody`
收在高级折叠区里，JSON 非法时阻止保存。**Plugins** 页里本 bundle 的配置页编辑同一行 `config`。
它不渲染的手写字段（`headers`、`imageTokens`、`imagePixelBudget`、`imageMaxBytes`、`catalog`、
`retryPolicy`，以及逐模型的 `defaults`）每次保存都会原样保留，仍可在 patch 里编辑。

托管 profile 里的凭据是引用而不是内联值：把 `apiKeyEnv` 设为引用名（例如
`DEEPSEEK_API_KEY`），再通过 harness 凭据服务保存密钥、在启动环境里导出它，或写进 harness home
的 `.env`。引用按请求解析；一个被点名却解析不到任何值的引用会让请求以 `MISSING_CREDENTIAL`
失败，而不是在未认证的情况下发出。从 OWCode 原样导入的档案可以保留内联 `apiKey`；它在到达请求头之前
按同一条规则判定——去掉首尾空白，空白或无法放进请求头的值以 `INVALID_CREDENTIAL` 拒绝并点名该设置，
而不是把请求转为未认证发送。

只挂载一次。若某套 composition 已经带了 `llm-service-lite` 行（已归档的
[dsh-lite](https://github.com/snnh/dsh-lite) fork 的 `dsh-base` bundle 曾带一行），那一行已经
接到本包：以不激活 bundle 的方式安装（`dsh plugin --profile web add -D
@snnh/dsh-llm-service-lite`）并沿用既有行即可。这一行只保留一层：后一层插入的同 id 行会替换
先前那行及其**整个 `config`**——patch 层从不深合并——因此第二行会静默丢掉第一行配置过的东西，
而不会挂载第二个实例。

## 路由名

<a id="route-names"></a>

同一套 composition 里挂载的各适配器之间，路由名必须唯一。上游标准 profile 随附的 `llm-pi-ai`
目录已经声明了常见服务商名（`deepseek`、`openai`、`anthropic` 等），因此优先选一个能点明端点
本身、又不会撞上已安装目录的独立路由 id——`deepseek-direct`、`company-gateway` 之类。路由名
被别的适配器占用时，该档案会被跳过并记录一条点明占用者的警告，而不会让整个挂载失败；其余档案
照常注册。写入时若有新增档案占用已被别的适配器声明的路由名，会在写入处被拒绝；改掉路由名就是
修复方式。插件也会按名拒绝第一方 DeepSeek 通道所拥有的路由；见[使用本包](#use-this-package)。

<a id="compatibility"></a>
## 兼容性

### harness 基线

本包走 `@deepseek-ai/dsh-llm` 的公开缝与 `@deepseek-ai/cordis` 的服务层，因此它面向**已发布的
harness 版本**而不是某个检出：它的 peer 就是这些 harness 包，而加载它的 profile 本就持有运行时
使用的那份拷贝。开发基线是 harness `0.3.0-rc.4` 与 `@deepseek-ai/cordis` `4.2.1`——
`devDependencies` 固定在这条线上，测试套件也在它之上运行。每个 `peerDependencies`（以及运行时依赖）
只声明最低版本（`>=`），最低为 harness `0.3.0-rc.1` 线与 `@deepseek-ai/cordis` `4.2.0`，因此 rc.1
或任何更新版本的 harness 线无需完全匹配即可满足。它要求 Node 24：
本包与 `@snnh/llm-api` 都声明 `engines: >=24`，而 harness 这条线的包自身不声明 `engines`。

harness 各条线带来的破坏性变更都已吸收在代码里，不再在文档里复述一遍：`internal/config` 候选钩子把被校验
的 fiber 作为第一个参数传入，而不是绑成 `this`；fiber 把解析后的文档放在 `effectiveConfig` 上，
`config` 只保留原始入参；harness 不再导出的凭据检查落在 `src/api-key.ts`。每次跟进基线版本，
[变更日志](CHANGELOG.md) 会列出该版吸收了什么。

有两条[已归档 dsh-lite](https://github.com/snnh/dsh-lite) fork 专属声明：运行时的 harness
带它们就用，不带就跳过——一条是配置界面查询"某个模型 id 该声明什么"的模型默认值注册缝，另一条
是模型信息上的 `outputModalities` 字段。该字段对所有路由都声明纯文本：生成的图片不在本适配器
能承载的范围内（见[已知限制](#known-limitations-and-deferred-work)）。

### 线协议库

线协议来自 registry 上的 `@snnh/llm-api`（`>=0.4.3`）。这个库有三件事值得在这里说明：

- **家族用于归组模型，一条路由就是一个家族。** 每条路由声明它本身那一个家族，并让所有模型绑定上去
  （见 `src/runtime.ts` 的 `LLM_API_FAMILY`）。自 0.3.1 起，仅靠 provider 解析的模型只会得到一条
  warning；家族本身不声明任何内容——线协议在 provider 上，各项能力在模型上。
- **请求默认值是显式开关。** 除非模型声明要让默认值补齐，库只发送调用方明确给出的值；这正是本插件
  档案里 `defaults` 的含义：每个模型都写 `apply: true`，因此档案声明的 temperature 在调用方未指定时
  仍会下发，而调用方自己的值始终优先。
- **失败有名字，不用猜。** `RATE_LIMITED`、`QUOTA_EXHAUSTED`、`INVALID_TOOL_ARGUMENTS` 都是独立错误码：
  被限流会重试、余额耗尽不会、被截断的工具参数按 harness 自己的词汇重试一次。流在没有终态事件时结束，
  每条线统一报 `error`，本插件据此报可重试的 `TRANSPORT`；Anthropic 的 `tool_use`/`tool_result`
  仍是严格配对——本插件构建的历史会给每个没等到结果的调用补上答复。

<a id="use-this-package"></a>
## 使用本包

当一个部署想自己描述模型服务商，而不是只能点名某个内置目录已经认识的厂商时，就挂载本插件。`providers` 字典就是全部配置面：每个键是一条路由，请求用 `GenerateOptions.provider` 选中它；值是这条端点所需的一切。

### 何时选它

本插件只做第三方端点的适配：它注册的每条路由都来自部署自己写的档案，第一方 DeepSeek 渠道保留自己的适配器。DeepSeek 默认就是那条渠道，因此它拥有的路由名——`deepseek-official` 与 `deepseek-account`，分别由 `@deepseek-ai/dsh-llm-deepseek-api-key` 与 `@deepseek-ai/dsh-llm-deepseek-account` 注册——在此处被按名拒绝，诊断里写明归属方，而不是先占用、再让插件加载失败。DeepSeek 自身就走那些官方模块——本适配器不是那条渠道的替代品。其余路由名不受限制：若某部署要通过本适配器接入一个兼容 DeepSeek 的端点，就用自己的路由名，并声明该端点自己的能力。同一个组合要服务多个端点时选它——国产模型 API、自建的 vLLM 或 SGLang 网关、公司网络里的代理——每一条都需要被完整描述，而不是从目录里推导。当 pi-ai 目录里已经有对应条目、能提供协议与模型能力时，选 `dsh-llm-pi-ai`。两者可以同时挂载：路由名已被别的适配器占用的档案会在挂载时被报告并跳过，而写入一条占用该名字的新档案会在写入处被拒绝（见[路由名](#route-names)）。

### 配置服务商档案

<a id="configure-provider-profiles"></a>

最小的可用档案只需点名端点、协议，以及会话可以请求的模型：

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

其余都有默认值，除了协议本身无法臆造的字段之外全部可选。下面的例子把整套词汇过一遍：四条协议与端点、
一个按请求头路由的代理、请求体附加字段、提示词缓存、并发度，以及[下文](#declare-what-a-model-can-do)
的能力声明。

```yaml
- id: llm-service-lite
  name: '@snnh/dsh-llm-service-lite'
  config:
    providers:
      # A provider reached at its published API, with the key from the seam.
      # （这里用 `deepseek-direct` 而非 `deepseek`：上游标准 profile 的 llm-pi-ai
      #   目录已经声明了纯厂商名——见上文「路由名」。）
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

| 字段 | 默认值 | 含义 |
|---|---|---|
| `displayName` | 路由键 | 选择面展示的标签；`providers` 的键仍然是请求选择的路由 |
| `enabled` | `true` | 该路由是否注册 |
| `interfaceType` | 必填 | `openai-chat-completions`、`anthropic-messages`、`openai-responses` 或 `google-generative-ai`；每个值各自选择一条传输 |
| `baseURL` | 协议默认端点 | 该路由所有模型的端点；省略时采用该协议惯用的主机与版本段 |
| `catalog` | 无 | 该路由的起始官方格式模型配置：服务商文件的路径，或它解析后的内容 |
| `apiKeyEnv` | 无 | 凭据引用，按请求经凭据缝解析 |
| `apiKey` | 无 | 内联凭据，供从别的工具导入的档案使用 |
| `headers` | 无 | 静态请求头；若同时点名凭据，凭据仍然覆盖 `authorization` |
| `promptCaching` | `false` | 该路由是否可标记缓存断点（仅 anthropic-messages） |
| `includeUsage` | `false` | 是否要求流式返回用量报告（仅 chat-completions） |
| `extraBody` | 无 | 该端点认识的其他顶层请求体字段 |
| `maxConcurrent` | `3` | 超过该并发后请求排队 |
| `streamIdleTimeoutMs` | `300000` | 两次流事件之间的最大空闲时长 |
| `retryPolicy` | normal，5 次 | 由 `dsh-llm-retry` 执行的服务商重试策略 |
| `models` | `[]` | 该路由对外声明的模型及其容量与能力 |
| `defaultContextWindow` | `256000` | 未声明上下文的模型所用的上下文容量 |
| `defaultMaxTokens` | `65536` | 未声明输出上限的模型所用的输出能力 |
| `imageRequestMaxBytes` | `20971520` | 单个请求承载的 base64 图片累计字节 |
| `imageRequestMaxImages` | `600` | 单个请求承载的图片出现次数 |
| `imageOffloadByteQuantum` | `10485760` | 一次确定性卸载步骤移除的字节 |
| `imageOffloadCountQuantum` | `20` | 一次确定性卸载步骤移除的出现次数 |

`models` 的每个条目描述该路由服务的一个模型：

| 字段 | 默认值 | 含义 |
|---|---|---|
| `id` | 必填 | 线上发送的精确模型 id，也是 `GenerateOptions.model` 所点的名字 |
| `name` | 即 `id` | 选择面展示的模型名 |
| `contextWindow` | 路由的 `defaultContextWindow` | 上下文容量（token） |
| `maxTokens` | 路由的 `defaultMaxTokens` | 模型声明的输出能力；Responses 线也把它当作请求上限 |
| `capabilities` | 无 | 在[声明模型能做什么](#declare-what-a-model-can-do)中声明的端点能力 |
| `imagePixelBudget` | 源尺寸 | 每张请求图片投影进的像素预算（`宽 × 高`），或 `low` 表示官方低细节网格 |
| `imageMaxBytes` | 适配器默认（2 MiB） | 单张请求图片的编码字节目标；没有一档能装下时取质量阶梯中最小的结果 |
| `imageTokens` | 无 | 为含图片的上下文计价所用的视觉 token 计价方式 |
| `defaults` | 无 | 调用方未给值时端点希望的请求参数（`temperature`、`topP`、`topK`、`maxTokens`） |

### 从官方配置文件开始

官方发行版为每个服务商发布一个配置文件——一张以 API 为键、条目键为 `chat:<id>` 的映射。`catalog` 把这样的文件转换为本适配器自己的词汇：API 成为路由的 `interfaceType`（`openai-completions` 转 `openai-chat-completions`，另有 `openai-responses`、`anthropic-messages`），`baseUrl` 成为 `baseURL`，所有模型共用的请求头成为路由的请求头，每个 chat 条目成为一个模型，带上它的 id、名称、`contextWindow`、`maxTokens`、输入模态与思考档位。模型的 `samplingParams` 成为它的 `defaults`，端点的采样设置因此是配置，而不是调用方的事。本适配器没有对应物的字段——`cost`、未建模的 `compat` 标志、`inputLimits`、以及它不服务的模型类型——会逐条报告而不是被猜测，路由照常服务。所有条目共用的请求头成为路由的 `headers`；只有彼此不一致、一条路由无法承载的请求头集合才会被报告。档案自己的字段优先于转换结果；`models` 缺省或为空时保留目录中的模型；协议或端点不一致、没有任何 chat 模型、或无法读取的文件，会让这条路由留下诊断，而不是变成一个转了一半的路由。

```yaml
providers:
  kimi-coding:
    catalog: /etc/dsh/official/kimi-coding.json
    apiKeyEnv: KIMI_CODING_API_KEY
```

### 声明模型能做什么

<a id="declare-what-a-model-can-do"></a>

模型条目的 `capabilities` 是对端点的声明，不是猜测：没写的就不声明，写下的要么被履行、要么在声明处被按名拒绝——绝不"接受却无人在用"。`effort` 列出可选的推理档位，其值即线上拼写，取值来自本适配器自己的七档——`minimal` 到 `ultra`——档案只能从中挑出该端点升级经过的子集。这份词表是闭集：写出表外的拼写会在写入档案处被拒绝；词汇表不同的网关先用 `extraBody` 配置那条线的字段，等到某一档值得为所有路由发布时再把它加进词表。`thinking` 列出可接受的思考模式（`enabled`、`disabled`、`adaptive`）。`thinkingStyle` 说明端点如何表达这个开关：`thinking: { type: … }`、顶层 `enable_thinking` 布尔值、始终思考的 `fixed`，或 `effort_only`——"只收档位、没有开关"的显式写法，与省略样式发出的是同一个请求。Gemini 模型声明 `adaptive`：它把选中的档位作为线上的 `thinkingLevel` 发出，并要求返回思考摘要——带签名的答案或调用正是由此而来。`reasoningContent` 声明端点会以 `reasoning_content` 返回思考，这正是后续请求得以回带既有思考的依据。`replayReasoning` 决定这份既有思考是否真的发回：缺省交给模型家族（见下），`true` 表示发回；后续轮次缺它就被拒绝的家族，不允许关闭。`tools` 声明是否允许发送工具声明：关闭的模型收到的请求里没有工具列表，而不是一份会被端点拒绝的清单。`modalities` 声明端点接受哪些输入——`text`、`image`、`video`。其中 `image` 已被承载：保留的图片按模型声明的像素预算（或源尺寸）从附件提供方读取，按模型的字节目标重新编码，并以 base64 内联内容部分发出，具体拼写由线协议自己决定；已被会话卸载的图片则贡献它的占位文本。工具返回的保留图片随其工具结果一起发送，Messages、Responses 与 chat-completions 线路均支持（线协议库默认内联发送）；Gemini 原生线拒绝工具结果图片。整条路由累计的请求由 `imageRequestMaxBytes`、`imageRequestMaxImages`、`imageOffloadByteQuantum` 与 `imageOffloadCountQuantum` 约束；超预算的请求以 `IMAGE_OFFLOAD_REQUIRED` 失败并给出必须卸载的最旧图片数量，而不是静默丢弃图片。`video` 被接受并以文件承载：一次视频出现以任何文件都会贡献的句柄文本抵达模型，原生部件要等 harness 自己的视频内容块。`responsesEncryptedReplay` 让 Responses 线索要 `reasoning.encrypted_content`，该库会在下一回合把对应的 reasoning item 原样交回。`systemPromptUpdate` 与 `toolUpdate` 声明 Messages 端点可以被要求的两种"会话中途读取"：把最新的 system 消息读作完整的生效提示词，以及把一次工具变更读作对声明列表中已有工具的启用或停用。声明其中任意一条，harness 才会把 `tool-addition` 与 `tool-removal` 块交给这条路由，而不是每回合重述提示词与工具列表；被推迟的工具，其声明随之带上 `defer_loading`。两条声明在除 Messages 之外的每条线上都会被拒绝——本插件承载的传输里，只有 Messages 有可供读取的中途 `system` 部件。`imageTokens` 声明端点自己的视觉 token 计价——扁平像素网格用 `{ kind: area, per: 750 }`，底价加逐方形瓦片计价用 `{ kind: tiles, tile: 512, base: 85, perTile: 170 }`——token meter 正是据此为含图片的上下文计价；未声明该字段的路由保留 meter 自己的结构化启发式，而不是本适配器臆造的数值。

**家族默认值。** 手写的档案写下作者已知的部分，其余交给模型家族：`src/model-defaults.ts` 是一张经过核对的表，记录主流家族官方文档里的参数——视觉模型接受的图片输入、家族平台自己的推理档位与默认档、思考开关的拼写，以及既有思考是否必须回传。表只填补档案留空的部分，因此档案写下的值永远优先；表里没有条目的模型保留适配器自己的保守答案；表内不设任何采样参数默认，因为各家的可用范围不一致，端点自己的默认胜过臆造的数值。每条都记下出处文档，且只认模型自家平台：中转商或网关对同一模型 id 的要求不作为依据。

这张表下面还压着库自己的那张。`@snnh/llm-api` 自带一份描述其所配置家族的 preset，`build/generate-family-defaults.mjs` 把它约简成 `src/model-defaults.generated.ts`——一份提交进仓库、可再生的表，而不是会各自漂移的第二份拷贝；`pnpm run generate:defaults` 重写它，CI 重跑生成器并在任何差异处失败。这一层只回答手写表没有条目的模型，且只承载与线协议无关的事实：上下文窗口、输出上限、可接受的输入模态。preset 里的思考档位与开关写法留在原处——那是按它自己 provider 的线协议拼写的，同一个模型在它那里出现在多条线上，而它的档位里还有本适配器词汇表没有的取值。

因此 Gemini 模型不必自己写容量：`gemini-4` 会解析到 preset 公布的数字，也就是上面示例里显式写出的那些。两层之上，档案永远优先。

模型条目的 `defaults` 声明该端点在调用方未给值时所希望的请求参数：`temperature`、`topP`、`topK` 与 `maxTokens`。每个值只在调用方自己没写时才会写出，因此默认值永远不会覆盖显式选择；`topK` 在 `openai-responses` 上被拒绝（那条协议没有 top-k 字段），其余三条线都承载；`defaults.maxTokens` 是未声明输出上限的调用方拿到的值。模型自己的 `maxTokens` 是能力而不是请求默认，三条线协议对输出上限的处理各不相同：`chat-completions` 仅在调用方（或声明的 `defaults.maxTokens`）给出上限时才发送 `max_tokens`，因此自己设有默认上限的端点会保留它；`anthropic-messages` 强制每个请求都带该字段，取值顺序是调用方的值 → `defaults.maxTokens` → 家族文档化的上限；`openai-responses` 同样总是发送 `max_output_tokens`：本适配器把模型的能力值声明为该路由的默认上限，取值顺序是调用方的值 → `defaults.maxTokens`；`google-generative-ai` 只在调用方或声明的 `defaults.maxTokens` 给出上限时才写 `generationConfig.maxOutputTokens`，与 chat 线一样把端点自己的默认上限留给端点。

图片请求需要挂载附件提供方（`attachments`）；只服务纯文本路由的部署从不挂载它，而声明了 `image` 却没有附件提供方的路由，会在端点看到任何部分调用之前就让请求失败。

### 运行期改配置

每次操作都会捕获当前的服务商集合。路由集合变化——或某条路由的显示名、重试策略变化（注册表在注册时捕获这些）——会就地把同一适配器实例重新注册，因此进行中的请求保持它启动时的端点，下一次请求才看到新配置。并发度属于准入层而非注册层：修改 `maxConcurrent` 会在下一次请求时更新该路由已有的队列，而不是重新注册，已经排队的请求保持原位。无法服务的档案在写入处就被拒绝；已经存下来的则保留其诊断、仍可被按名寻址，而不是把其他路由一起拖垮；路由名被别的适配器占用的档案会在挂载时被报告并跳过（见[路由名](#route-names)），而不是让整个组合失败。

### 从端点发现模型

配置面在编辑或起草一条路由时，本插件回答"这个端点能提供哪些模型"。已配置的路由在 Host 内部提供已存的端点、协议、请求头与凭据——但只发往该路由自己声明的那个端点；草稿若指向另一个端点，这次查询不会带上该路由存下的任何东西，因此一次未保存的改动无法把已存凭据改投他处，只有草稿里输入的一次性凭据会随该次查询发出。列表读取本身属于 `@snnh/llm-api`：草稿被建成一份一次性配置再向它提问，因此 OpenAI 兼容端点按 `GET {baseURL}/models` 走 bearer 认证读取，Anthropic Messages 端点则带 `x-api-key` 与 `anthropic-version`，读的是该库认识的那些形态——标准 `data` 数组与增强的 `models` 映射。Gemini 路由同样走它自己的 `GET {baseURL}/models`，带 `x-goog-api-key`，并把端点列出的 id 去掉 `models/` 前缀。回复只是候选元数据，供配置面采用：不落盘任何内容，路由服务什么由用户保存的档案决定。失败会保留该库答案应得的 harness 代码：凭据被拒绝是 `AUTH`，被限流是 `RATE_LIMIT`，端点自身出错是 `SERVER`，而读不出列表是 `DISCOVERY_FAILED`；本插件不服务的协议在发出任何请求之前就按 `INVALID_CONFIG` 拒绝。

### 失败与恢复

每个失败都带一个稳定的 harness 错误码；同一个 HTTP 状态可能对应几种完全不同的情况，这里把它们分清楚，
恢复策略才能按语义（而不是按状态码）行动：

- **`RATE_LIMIT`** —— 路由被限流。端点要求的等待时间随失败一起带出，稍后再试正是它要的。
- **`QUOTA`** —— 账户余额耗尽，重试解决不了。
- **`INVALID_TOOL_ARGUMENTS`** —— 工具调用的参数流没能成为合法 JSON。重新采样一次是有价值的，
  所以这不算作废的回合。
- **`CONTEXT_WINDOW_EXCEEDED`** —— 请求超出了模型窗口，这正是 agent 触发压缩而不是重试的那个码。
- **`AUTH`**、**`MISSING_CREDENTIAL`** —— 凭据被拒绝，或被点名的引用解析不到任何值；在凭据改变
  之前都是终局。凭据缺失时请求绝不会在未认证的情况下发出。
- **`TRANSPORT`**、**`SERVER`**、**`TIMEOUT`**、**`MALFORMED_RESPONSE`**、**`EMPTY_RESPONSE`**
  —— 调用没有完成、端点自身失败、流静默超过 `streamIdleTimeoutMs`、应答读不出来，或应答里没有任何
  内容。没有终态事件就结束的流报 `TRANSPORT`，而不会被当成一个正常结束的回合。
- **`INVALID_REQUEST`**、**`INVALID_CONFIG`**、**`UNKNOWN_MODEL`**、**`UNSUPPORTED_CONTENT`**、
  **`UNSUPPORTED_OPTION`** —— 请求、路由、模型或内容是这个端点答不了的；改动其中之一之前都是终局。
- **`IMAGE_OFFLOAD_REQUIRED`** —— 请求携带的图片负载超出路由允许的上限，错误信息会说明该卸载多少个
  最早的图片出现。
- **`ABORTED`** —— 调用方取消了这次调用。

一条路由的 `retryPolicy` 决定哪些码会被重发：默认策略（`normal`，重试 5 次）重发
`RATE_LIMIT`、`TRANSPORT`、`SERVER`、`TIMEOUT`、`EMPTY_RESPONSE` 与 `INVALID_TOOL_ARGUMENTS`，
档案也可以给出自己的清单。重发不在这里重新推导请求——它发生在持久步骤边界——因此重试总是重新向端点发问。

发现模型有自己的码：列表读不出来是 `DISCOVERY_FAILED`；而端点真给出了拒绝时，保留它应得的那一个
（`AUTH`、`RATE_LIMIT`、`SERVER`）。完整码表在 harness 自己的定义里，本适配器只会上面的这些。

### 前缀复用率

带前缀缓存的端点会报告一轮请求的 prompt 里有多少来自缓存；harness 把这个拆分带过来——`inputTokens`
是完整读取的部分，`cacheReadTokens` 是命中缓存的部分。缓存只能回答它已经见过的文本，所以一轮能复用的
上限就是**上一轮**在同一路由、同一模型上发出的 prompt：复用率是 `cacheReadTokens(n) / prompt(n-1)`。
本轮自身 prompt 的命中占比（`cacheReadTokens(n) / prompt(n)`）作为副字段一并给出，因为「上一轮的前缀有
多少回来了」与「这一轮省了多少」是两个问题——一轮很长的请求只复用了很短的旧前缀时，复用率高而占比小。

```ts
import { REUSE_SERVICE } from '@snnh/dsh-llm-service-lite'

const reuse = ctx.get(REUSE_SERVICE)          // 由挂载了路由的那个实例提供
reuse.of('deepseek-direct')                   // 该路由，跨模型合计
reuse.of('deepseek-direct', 'deepseek-chat')  // 单个模型
reuse.snapshot()                              // 先每路由、再每模型，已排序
```

快照给出 `turns`、`promptTokens`、`cachedTokens`、`freshTokens`、
`reusableTokens`（可被复用的那些前序 prompt 之和）、`rate` 与 `lastRate`（累计与最近一轮）、
`difference`（回来的与可回来的之间的差值：为负表示上一轮前缀有部分没被复用，为正表示命中了更长的共享前缀），
以及 `share` / `lastShare`。路由与模型的第一轮没有前序 prompt，因此不给复用率：由别的会话暖起来的缓存
仍可能让它有占比，但把那个占比当成复用率，等于凭空造出一个分母。账本按记录顺序而非会话计数——缝里不带
会话身份——所以同一路由与模型上并行交错的两个对话共用这个「上一轮」位置（见[已知限制](#known-limitations-and-deferred-work)）。反过来也会发生：端点若用另一个会话
暖过的更长前缀回答了这一轮，复用率就会大于 1——那是缓存在说，上一轮并不是它手里最长的那段匹配。

本适配器流过的每一轮都会计入。直接构造适配器的调用方读到的就是同一个对象 `adapter.reuse`；这些数据按
路由名归类，而路由名在 harness 注册表里唯一，所以无论有多少实例往进程里挂过路由，一份账本就能说明整个进程。

<a id="understand-the-implementation"></a>
## 理解实现

### 设计信条

三条规则塑造了这个包。档案即全部事实：不从内置目录推导任何东西，因此不是 OpenAI、Anthropic、DeepSeek 的端点是被"配置"出来的，而不是被特判的。声明即承诺：请求路径只发送档案声明过的东西，绝不自行发明开关。失败在发生处归类：线协议库把每个 HTTP 状态与错误体收敛成它自己的判断，本插件再把它改写为 harness 词汇——服务商的限流仍可重试，余额耗尽按终局处理，超长提示词则是触发压缩的那个代码。

### 源码地图

| 文件 | 职责 |
|---|---|
| `src/index.ts` | 插件：档案解析、路由注册、配置目录、模型发现 |
| `src/config.ts` | 配置 schema 与档案词汇表 |
| `src/profiles.ts` | 校验档案并物化为路由事实 |
| `src/model-defaults.ts` | 已核对的家族表：各主流模型家族文档化了什么 |
| `src/model-defaults.generated.ts` | 库自带 preset 约简后、本适配器实际承载的那部分事实 |
| `src/official-catalog.ts` | 把官方服务商文件转换成本适配器的词汇 |
| `src/models.ts` | 把模型事实投影到服务缝的模型词汇 |
| `src/adapter.ts` | 适配器：按路由快照、准入、空闲看门狗、派发 |
| `src/runtime.ts` | 每条路由一个 `@snnh/llm-api` 实例，由解析后的档案构建 |
| `src/request.ts` | 持久历史到该库请求词汇的映射，含配对修复 |
| `src/stream.ts` | 该库的统一事件到 harness 分块，含 token 记账 |
| `src/reuse.ts` | 前缀复用率：单轮比值与累计值，供其他插件读取 |
| `src/replay.ts` | 适配器私有的回放元数据：带签名的思考、加密推理与 Gemini 的 thought signature |
| `src/failure.ts` | 把该库的失败改写为 harness 稳定代码 |
| `src/api-key.ts` | harness 不再导出的凭据检查 |
| `src/limiter.ts` | 按路由的 FIFO 准入控制 |
| `src/discovery.ts` | 供配置面使用的端点问询，经该库完成 |
| `src/images.ts` | 经附件提供方的请求图片投影与视觉 token 计价 |

### 注册与配置目录

没有档案的挂载不注册任何路由：在其设置段提供档案之前，插件不持有路由——这正是基础组合可以把它挂成休眠态的原因。本实例挂载的每条路由都会出现在可配置服务商目录里，包括已停用或当前无法服务的那些，配置面因此能按名寻址并修复它们。若某条档案的路由名已被另一个挂载的适配器占用而遭跳过，它不会出现在目录里——那个名字属于另一家族，改掉档案的路由名才是修复方式（见[路由名](#route-names)）。

### 分工

三条线协议属于 `@snnh/llm-api`，本插件不重述它们。本插件负责的是围绕它们的这道缝：

- **路由事实。** `src/runtime.ts` 把一条解析后的档案变成一份库配置：协议、端点、凭据、请求头、缓存模式、`extraBody`、带容量与能力的模型目录，以及家族文档化的输出上限。档案没有列出的模型按需声明——正是 `resolveModel` 报告的那份事实——因此只靠家族默认值描述的端点也能服务会话点名的 id。
- **请求。** `src/request.ts` 把 harness 的持久块搬进该库的消息列表，并完成任何端点读取之前都需要的修复：无人回答的调用补占位结果，孤儿结果被丢弃，同一回合内重复的调用 id 折叠为首次出现，后续回合再次使用的 id 在本次请求里换用新 id 以保留两边的调用与结果，同一调用只留首条结果，无法解析的参数串变成 `{}`。开头的 system 回合成为请求的 system 提示；其后的 `system` 或 `developer` 回合就地保留为 system 消息，工具增删写成该库的 `toolChanges` 引用列表。
- **推理与签名。** 只有当历史由产生它的同一服务商写下时才回带思考。带签名的思考连同签名一起回放——签名取自助手消息上的适配器私有回放元数据，那是 harness 专为此保留的唯一位置——而一条签名已全部丢失的 Messages 回合完全不发思考，而不是发一个端点会用 400 拒绝的请求。Gemini 的 thought signature 走同一个信封：答案带着它被发出时的签名，调用则同时保留签名与服务商分配的调用 id，配对的结果再把它交回去，端点才能对上。
- **流。** `src/stream.ts` 从该库的增量与整体值事件重建块的身份、顺序与关闭，在两条 OpenAI 线上把缓存命中的提示词 token 从包含它们的总数里拆出来，而 Messages 线本身分项报告、不做减法；终态原因被映射成 harness 的收尾。拒答是完成的回合，被截断的流是可重试的传输失败，干净但无内容的流则是 harness 称之为 `EMPTY_RESPONSE` 的退化完成。
- **失败。** `src/failure.ts` 依据该库暴露的事实——状态码、代码与消息——分类，因为两套词汇在要紧处并不一致：该库把限流并入 `QUOTA`，而 harness 让 `RATE_LIMIT` 可重试、`QUOTA` 终局；该库只按自己的措辞识别超长提示词，而 harness 需要 `CONTEXT_WINDOW_EXCEEDED` 才会触发压缩。

<a id="further-exploration"></a>
## 延伸阅读

- [LLM 流式子系统](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/llm-streaming.zh.md) —— 本包实现的消息与块类型、组装后的请求，以及适配器契约。
- [服务商指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.zh.md) —— 部署如何在发行组合上配置服务商。
- [OpenWebCode](https://github.com/snnh/openwebcode) —— 本适配器遵循的服务商档案模型。

<a id="model-experience"></a>
## 模型体验

**Plugins** 页上的服务商配置页只面向操作者：它编辑 Host 配置，不向模型贡献任何提示词、工具或上下文面。下面描述的模型体验不受该页面影响。

### 经适配器发出的请求

#### 模型看到什么

harness 组装出的对话原样：系统提示词作为开头的 system 消息，用户与助手回合按序排列，工具声明为函数 schema，每个工具结果紧邻它所回答的调用。请求会附加该端点自己的 `extraBody` 字段，以及——当模型声明了如何拼写时——调用方选中的档位与思考开关。

#### token 影响

请求不携带适配器撰写的系统提示词文本；本适配器贡献的文本都是确定性的——为始终没有落地的工具结果补的占位文本、被卸载的图片出现次数所占的占位文本，以及 Messages 线里无法以其他方式承载的助手回合所用的 `[context trimmed]` 标记。chat-completions 请求里的 `max_tokens` 仅在调用方给出、或档案声明了 `defaults.maxTokens` 时才出现，因此自己设有默认上限的端点会保留它；Messages 协议强制要求输出上限，取值顺序是请求 → 档案的 `defaults` → 家族文档化的上限；Responses 线总是发送 `max_output_tokens`，因为该路由把模型的能力值声明为默认上限。

#### KV 缓存影响

翻译里没有任何逐请求随机量：同一段历史产生同一份请求字节，服务商侧的前缀缓存因此跨回合持续有效。标记了 `promptCaching` 的路由以显式缓存交给该库，它会标记 system 提示、最后一条工具声明与最后一条消息；未标记的路由则该库不添加任何缓存标记。

### 服务商的响应

#### 模型看到什么

内容增量成为文本块，思考成为思考块，带签名的思考与带签名的答案都把签名留存为回放元数据，工具调用分片拼成一个个调用。服务商自己的停止原因被映射到 harness 词汇；没有停止原因就结束的流是传输失败，而不是完成的回合。

#### token 影响

端点发送用量时才上报用量，缓存命中的提示词 token 按 harness 契约从输入计数中分离：`inputTokens` 不含服务商从缓存提供的那部分，后者计入 `cacheReadTokens`。

#### KV 缓存影响

回带的思考与服务商返回的字节一致——文本、签名与 redacted 块——因此会回显思考的路由保持其缓存前缀稳定；未声明思考回放的路由完全不发思考，而不是发一段转述。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- **四条协议，四条线。** 各协议的特性由该库承载，其中一些永远到不了会话：Responses API 的服务端工具活动（`server_tool`、`web_search_call`）在 harness 里没有对应块，因此被忽略而不是被臆造；也不发送 `store` 字段，因此想要服务端状态的部署应把它排除在请求路径之外。Gemini 自己的服务端接地同理——没有对应块，也就不被臆造。
- **生成的图片不被承载。** 用图片作答的模型不在该库事件模型的范围内，因此 `capabilities.imageOutput` 已移除：所有路由都声明纯文本输出，需要生成图片的会话应走声明了该能力的适配器路由。输入图片、其投影与视觉 token 计价不受影响。
- **配置在 Models 页扩展席位、插件页或 patch 里。** 本包填充 Models 页的适配器家族扩展席位，也提供 **Plugins** 页里本 bundle 的配置页；其余手写字段仍写在 profile 的 `cordis.patch.yml` 里（见[挂载](#mount)）。
- **视频输入以文件抵达，而不是活动画面。** 声明的 `video` 输入以任何附件都会贡献的文件句柄承载，因为 harness 还没有视频内容块——Gemini 的线协议有视频部件，但会话里没有任何东西能作为部件抵达它。`image` 输入已被承载，档案通过 `imageTokens` 声明的计价同样被承载；未声明该字段的路由保留 meter 的结构化启发式；字节旁边也不会附带适配器自撰的说明文本，因此一条被计价的出现次数只计入端点实际收取的视觉 token，不计入本适配器臆造的部分。
- **适配器侧不重试。** 该库被配置为每次调用只尝试一次，重试策略由 `dsh-llm-retry` 在持久步骤边界执行，重试会重新推导整个请求。
- **回放元数据是适配器私有的。** 每个响应一个信封，按发出的块序号保存各块的服务商值：思考块的签名、redacted 载荷或 reasoning item，Gemini 答案的 thought signature，以及 Gemini 调用的签名与服务商自己分配的调用 id。版本 2 写这些字段；在有 thought signature 之前写下的版本 1 信封，其思考仍然照旧回放。它只由本适配器写入，只回放给产生它的服务商，遇到别的适配器、别的模型或更旧的 schema 时被忽略。
- **中途变更属于端点自己的契约。** 声明了 `systemPromptUpdate` 或 `toolUpdate` 的路由会以 `system` 角色历史消息接收它们：`@snnh/llm-api` 按会话给出的位置原样承载，并自行补上该部件需要的 beta 头。任何内容都不会被搬移或丢弃：这条消息能写什么、能落在哪些回合之间，都是端点自己的规则；而 system 角色根本承载不了的块，会在请求发出之前以 `UNSUPPORTED_CONTENT` 拒绝。
- **前缀复用率计的是记录顺序，不是会话。** 适配器拿不到会话身份，所以一轮是跟同一路由与模型上**最近记录**的那一轮比较。因此同一路由与模型上并行交错的两个对话共用这个位置：后者的复用率是对「最后被记录的那一轮」测出来的，若那一轮更短，读数可能大于 1。串行使用——同一路由与模型同一时刻只有一个对话——才是这些数字所描述的情形。
- **没有用量报告就没有流式用量。** 从不发送用量块的服务商，其 token 记账交给 harness 的估算器。

<a id="dev-note"></a>
### 开发备注

两者是刻意共存的：目录路由是通往已知服务商的最短路径，这条路由则是通往任何"非已知"端点的诚实路径。

<a id="development"></a>
## 开发

```sh
pnpm install              # 安装已发布的 harness peer
pnpm run typecheck        # tsc -b：src -> lib/types
pnpm run typecheck:tests  # tsconfig.test.json：src + tests，不产出
pnpm run check            # typecheck、typecheck:tests 与测试套件
pnpm test                 # vitest，tests/**/*.spec.ts
pnpm run generate:defaults # 从库的 preset 重写家族表
pnpm run build            # 先清空 lib，再类型检查、打 host 包，最后打浏览器包
```

`tsconfig.test.json` 负责类型检查测试；随包发布的 `tsconfig.json` 不包含它们。CI 在 Node 24 上运行
`pnpm run check`、家族表漂移检查与构建。本包是纯 ESM，且只打包自己的代码：所有 harness 包保持外部依赖，因为加载本插件的
profile 本就持有它们唯一的运行时拷贝。`build/client-bundle.mjs` 把产出的浏览器半边包装成客户端模块系统的
工厂格式（`lib/client.js`，即 `./client` 导出的目标），把 React 与共享 UI 包留给页面冻结的模块表。

除运行入口外，本包还自带声明：`cordis.patch.yml` 是挂载插件行的 bundle 层，
`package.json` 的 `dsh.bundle.patch` 指向它，`locale/*.json` 与 `icon.svg` 则是插件清单在不加载
插件代码的前提下读取的显示资源。`tests/declaration.spec.ts` 把这三者绑在一起，因此新增资源时
记得让 `exports` 与 `files` 覆盖到。

## 许可证

MIT。本插件实现的 harness 接缝来自
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（同为 MIT）；
插件本身是由 [snnh](https://github.com/snnh) 维护的社区代码。
