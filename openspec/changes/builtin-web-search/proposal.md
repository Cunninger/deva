# Proposal

## Why

目前 Deva 仅内置了按已知 URL 抓取单页内容的 `web_fetch` 与重型交互式 `browser`，缺少开箱即用的联网搜索工具——连内置 `Research` 资料调研子智能体也不得不在提示词中写明「你没有搜索引擎，要从已知入口取材」，导致用户在查最新文档、检索报错、调研第三方库或执行每日资讯定时任务时，若未提前手工配置外部搜索 MCP 服务便无法自主检索。新增内置 `web_search` 工具（默认 `auto` 模式：优先使用已配置的搜索服务商 API，未配置密钥时自动回退免配置网页搜索兜底），可立刻补齐主对话、子智能体、项目成员与定时任务开箱即用的联网调研能力，同时支持按需接入高质量搜索 API 获得稳定可靠的检索体验。

## What Changes

- **In Scope（本次变更范围）**：
  - **内置 `web_search` 工具注册、并发执行与全场景赋能**：
    - 在 `main/services/tool-catalog.ts` 登记 `web_search: { category: 'read', parallel: true }`，纳入只读可并发工具集（`PARALLEL_READ_TOOLS`），支持同一步多条 `web_search` 与 `web_fetch` 并发执行，且对**主对话、子智能体、项目成员会话、无人值守定时任务**默认开放。
    - 在 `main/services/tools.ts` 的 `fullToolSpecs`（常驻完整定义，不放入 `DEFERRED` 按需加载表，省去额外 `tool_search` 往返并直接兼容只读子智能体）与 `toolHandlers` 接入独立模块 `main/services/web-search.ts`。
    - 在 `main/services/tool-results.ts` 的 `CLEARABLE` 登记 `'web_search'`，接入超长输出落盘预览（`spillLongOutput`）与提示缓存过期后的历史旧结果自动清理。
    - 在 `main/services/subagents.ts` 将 `'web_search'` 加入 `READONLY_TOOLS`（向 `Explore`、`Plan`、`Research` 开放），更新 `RESEARCH` 子智能体职责提示词（解除「没有搜索引擎」限制，指导通过 `web_search` 检索一手来源并配合 `web_fetch` 核实全文），并同步更新 `main/services/chat-prompts.ts` 与 `main/services/browser/index.ts` 的工具引导说明。
  - **独立搜索执行模块与多源 `auto` 路由（`main/services/web-search.ts`）**：
    - 工具参数支持必填 `query`，以及可选 `max_results`（默认 `8`，上限裁剪至 `1..20`）、`recency`（`'day' | 'week' | 'month' | 'year'` 时间范围过滤）、`include_domains`（限定域名列表）与 `exclude_domains`（排除域名列表）。
    - 全程复用主进程 `httpFetch`（Chromium 网络栈、系统证书库与环境变量/系统代理回退），联动 `ctx.signal`（中止回合时立即取消在途 HTTP 请求）与 15 秒超时护栏，输出统一的编号 Markdown 结果列表（标题、链接、时间/摘要）与本地化结果条数摘要。
    - 支持默认 `auto` 模式与显式指定后端：
      1. **可插拔 API / 自建后端**：内置对接 **Tavily**、**Bocha（博查，国内网络直连友好）**、**Serper**、**Brave Search** 与自定义实例地址的 **SearXNG**（JSON 接口）。显式选中某服务商时直调该后端（缺密钥或地址时给出明确配置提示）；处于 `auto` 模式时，优先按序选用已配置密钥（或有效 SearXNG 地址）的后端。
      2. **零密钥开箱即用兜底**：`auto` 模式下未配置任何搜索 API 时，自动执行免配置网页搜索兜底（DuckDuckGo HTML 与 Bing 国内版 HTML 双源互备解析）；单源网络不可达或无有效结构时自动切换备选源，若遇到反爬频率限制或人机验证页面，**绝不绕过验证码**，直接返回清晰的受限提示并告知可在设置中填入搜索 API 密钥。
  - **配置与加密密钥存储复用（零新增 IPC）**：
    - 非敏感配置项 `webSearch: { provider, searxngUrl? }` 存入既有 `~/.deva/config.json`（经 `writeFileAtomic()` 原子写盘）。
    - 各服务商 API 密钥复用既有 `main/services/secrets.ts`（`safeStorage` 加密存于 `~/.deva/secrets.json`），采用命名空间键名 `search:tavily`、`search:bocha`、`search:serper`、`search:brave`，明文永不出主进程，渲染层直接复用现有 `window.deva.config` 与 `window.deva.secrets` 接口。
  - **桌面时间轴卡片、远程 IM 状态与独立搜索设置组件**：
    - 在桌面渲染层 `renderer/src/features/chat/blocks.tsx` 登记 `web_search` 图标与动词键，并在 `flowObject` 识别 `args.query`，在时间轴呈现 `正在搜索网页 <query>` / `已搜索网页 <query>  N 条结果`；在 `main/services/remote/hub.ts`（`TOOL_HINTS`）补充远程 IM 状态文案 `正在搜索网页`；在 `renderer/src/i18n/messages.ts` 对称补齐中英文词条。
    - 新建 `renderer/src/redesign/SearchSettings.tsx`（遵守 `AGENTS.md` 800 行上限，不往 871 行的 `SettingsPane.tsx` 堆砌实现），在「设置 › 通用」挂载联网搜索配置区（服务商切换、防抖自动加密保存的 API Key 输入框与清除按钮、SearXNG 地址输入）。
- **Out of Scope（非目标）**：
  - **绝不求解、点击或绕过任何 CAPTCHA / 反机器人挑战门禁**（触发反爬挑战时仅回退备选源或如实报错引导配置官方 API Key）。
  - 不在 `web_search` 内部自动抓取搜索结果链接的网页正文（网页全文获取继续由模型按需调用 `web_fetch` 或 `browser`）。
  - 不修改 `apps/relay`、`apps/relay-node`、`shared/chat-protocol.ts`、`preload/index.ts` 与手机端 `src/mobile/`（手机端对话界面不渲染工具步骤时间轴）。
  - 不新增任何第三方 HTML 解析或搜索 SDK 依赖（零新增 npm 包）。

## Capabilities

### New Capabilities

- `builtin-web-search`: 内置联网搜索工具 `web_search` 的全场景注册与并发调度、`auto` 多源路由（Tavily / Bocha 博查 / Serper / Brave / SearXNG 及零密钥双源网页兜底）、域名与时效过滤、配置与加密密钥存储、设置页搜索配置界面，以及桌面时间轴和远程渠道的状态展示。

### Modified Capabilities

<!-- 无既有主 specs 变更 -->

## Impact

- **受影响包**：仅 `apps/desktop`（`@deva/desktop`）；`apps/relay` 与 `apps/relay-node` 无改动。
- **跨进程协议与 Preload 边界**：零新增 IPC 通道（完全复用既有 `config:get` / `config:get-sync` / `config:set`、`secrets:set` / `secrets:has` / `secrets:delete` 以及通用 `tool_call` / `tool_result` 对话流事件）。
- **主进程模块**：
  - 新增 `apps/desktop/src/main/services/web-search.ts`：封装 `WEB_SEARCH_TOOL_SPEC`、参数归一化、后端选择路由、5 类结构化后端适配器（Tavily / Bocha / Serper / Brave / SearXNG）、零密钥双源 HTML 解析兜底、超时与 `AbortSignal` 联动及 Markdown 格式化输出。
  - 轻量接线：`tool-catalog.ts`（新增 1 行只读并发特征）、`tools.ts`（导入并注册 `WEB_SEARCH_TOOL_SPEC` 与 `webSearchTool`，不膨胀 1892 行大文件）、`tool-results.ts`（`CLEARABLE` 新增 `'web_search'`）、`subagents.ts`（`READONLY_TOOLS` 新增 `'web_search'` 并更新 `RESEARCH` 提示词）、`chat-prompts.ts` 与 `browser/index.ts`（补充工具引导）、`remote/hub.ts`（`TOOL_HINTS` 新增 1 行提示）。
- **渲染层模块**：
  - 新增 `apps/desktop/src/renderer/src/redesign/SearchSettings.tsx`：封装联网搜索服务商选择、加密密钥防抖保存/清除与 SearXNG 地址输入。
  - 轻量接线：`SettingsPane.tsx`（在 `GeneralPane` 挂载 `<SearchSettings />`）、`features/chat/blocks.tsx`（`TOOL_META` 新增 `web_search` 与 `flowObject` 提取 `query`）、`i18n/messages.ts`（中英文对称新增工具动词与搜索设置词条）。
