# Design

## Context

变更动机与功能边界见 [proposal.md](./proposal.md)，外部可观测行为契约见 [specs/builtin-web-search/spec.md](./specs/builtin-web-search/spec.md)。

当前 Deva 代码库与新增内置联网搜索工具相关的架构现状与约束如下：
- **工具注册与闸门流水线（`AGENTS.md`）**：
  - `main/services/tool-catalog.ts`（106 行）是所有内置工具权限分类（`read | edit | exec`）、同一步并发标记（`parallel: true` → `PARALLEL_READ_TOOLS`）及可用范围排除表（`SUBAGENT_EXCLUDED`、`UNATTENDED_EXCLUDED`、`MEMBER_EXCLUDED`）的唯一事实来源。
  - `main/services/tools.ts` 已达 **1,892 行**（远超 `AGENTS.md` 约 800 行上限）；既有记忆工具 `memory-tools.ts`（235 行）和浏览器工具 `browser/index.ts` 均采用「独立服务模块实现规格与处理函数，`tools.ts` 仅在 `fullToolSpecs` 与 `toolHandlers` 各引用一行」的解耦模式。
  - `main/services/agent-loop.ts` 的 `loopTools` 表仅用于**闸门前特判交互/会话控制工具**（`ask_user`、`exit_plan`、`todo_write`、`skill`、`tool_search`、`mount_workspace` 与成员工具）；普通只读工具**不进 `loopTools`**，而是经 `PARALLEL_READ_TOOLS` 预取并发执行后过 `runGatedTool` 常规通道（只读不写会话历史结构，无需额外调用 `historyLocked()`）。
- **出站 HTTP 与代理兼容（`main/http.ts`）**：主进程所有出站请求统一走 `httpFetch`（基于独立无 Cookie 内存分区 Chromium `session.fetch`，走系统根证书库；默认认 `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` 环境变量，未设环境变量且命中 `PRE_DELIVERY` 连接前错误时自动探测系统代理重试一次并按 origin 记忆线路）。
- **配置与密钥分离存储（`main/services/config.ts`、`main/services/secrets.ts`）**：
  - `~/.deva/config.json` 存放明文非敏感配置，`setConfig()` 内部已调用 `writeFileAtomic()`（`main/services/atomic-write.ts`）原子落盘，渲染层可经 `window.deva.config.getSync()` / `set()` 直接读写。
  - `~/.deva/secrets.json` 存放 `safeStorage` 加密后的 base64 密文（同样经 `writeFileAtomic()` 同步原子落盘），`secrets:set` / `secrets:has` / `secrets:delete` 接受任意字符串键（MCP 已使用 `mcp:<serverId>:<field>` 命名空间约定），明文仅在主进程内由 `getSecret(key)` 解密读取。
- **渲染层规模约束（`AGENTS.md`）**：`renderer/src/redesign/SettingsPane.tsx` 已达 **871 行**（超 800 行），`renderer/src/features/chat/blocks.tsx` 已达 **2,320 行**。因此搜索设置 UI 必须拆入 `renderer/src/redesign/` 下的新组件文件，`SettingsPane.tsx` 与 `blocks.tsx` 仅做最小表项和单行挂载。

## Goals / Non-Goals

**Goals:**
- 以独立模块 `main/services/web-search.ts`（单文件 < 450 行，各后端适配与解析拆为 < 80 行的具名阶段函数）和 `renderer/src/redesign/SearchSettings.tsx`（< 260 行）完成实现，零新增 npm 依赖、零新增 IPC 通道。
- `web_search` 作为常驻只读并发工具（不进 `DEFERRED`、不进 `loopTools`），一次改动同时打通主对话、通用/只读子智能体（特别是解锁 `Research` 子智能体）、项目成员与无人值守定时任务。
- 兼顾国内与海外网络环境：提供国内可直连的 **Bocha（博查）**、**Tavily** 与 **Bing 国内版 HTML 兜底**，同时支持海外/代理环境常用的 **Serper**、**Brave Search**、**DuckDuckGo HTML** 与自建 **SearXNG**。
- 严格把守安全与合规红线：密钥零明文出主进程；网页兜底遇反爬挑战 / 验证码（HTTP 202/403/429 或挑战表单）立即放弃该源，绝不执行任何绕过或求解逻辑。

**Non-Goals:**
- 不改动会话历史结构（不涉及删轮、压缩、回滚或开启新回合，不触碰 `historyLocked()` 门禁路径）。
- 不为搜索单独维护持久 Cookie 或调用重型隐藏 BrowserWindow 渲染搜索页（所有请求均走无状态 `httpFetch`）。
- 不改动手机端 `src/mobile/`（手机端 `chat.tsx` 不展示工具时间轴）与中转服务 `apps/relay*`。

## Decisions

### 1. 工具登记位置：常驻 `fullToolSpecs` + `tool-catalog.ts` 只读并发（不进 `DEFERRED` 与 `loopTools`）
- **选择**：
  - **`main/services/tool-catalog.ts`**：在只读区登记 `web_search: { category: 'read', parallel: true }`。由此自动进入 `PARALLEL_READ_TOOLS`（同一步多条 `web_search` / `web_fetch` 并发预取）、`builtinCategory('web_search') === 'read'`（在所有分级权限模式下均按只读自动放行），且不被 `SUBAGENT_EXCLUDED` / `UNATTENDED_EXCLUDED` / `MEMBER_EXCLUDED` 排除。
  - **`main/services/tools.ts`**：在 `fullToolSpecs` 紧随 `web_fetch` 放入 `WEB_SEARCH_TOOL_SPEC`，在 `toolHandlers` 登记 `web_search: webSearchTool`；**不放入 `DEFERRED`**，也**不放入 `agent-loop.ts` 的 `loopTools`**。
  - **`main/services/subagents.ts` 与 `tool-results.ts`**：将 `'web_search'` 加入 `READONLY_TOOLS` 白名单并重写 `RESEARCH` 提示词中「没有搜索引擎」段落；将 `'web_search'` 加入 `tool-results.ts` 的 `CLEARABLE` 集合。
- **备选方案**：将 `web_search` 登记为 `DEFERRED` 按需加载工具。这会导致首次搜索多耗费一轮 `tool_search` 请求，且迫使原本无需 `tool_search` 的只读子智能体（`Explore` / `Plan` / `Research`）额外携带 `tool_search`，得不偿失（`web_search` 的完整 schema 仅约 150 token）。

### 2. 统一工具入参 Schema 与跨后端过滤映射
- **选择**：`WEB_SEARCH_TOOL_SPEC` 定义简洁、正交的 5 个参数：
  - `query`（`string`，必填）：搜索关键词（可含搜索语法）。
  - `max_results`（`integer`，可选，默认 `8`，裁剪至 `1..20`）：最大返回条数。
  - `recency`（`'day' | 'week' | 'month' | 'year'`，可选）：按发布时间过滤近期结果。
  - `include_domains`（`string[]`，可选）：仅检索这些域名（规范化剥离协议前缀与路径，如 `docs.python.org`）。
  - `exclude_domains`（`string[]`，可选）：排除这些域名。
- **跨后端参数适配策略**：
  - **域名过滤**：Tavily 原生传 `include_domains` / `exclude_domains` 字段；其余后端（Bocha、Serper、Brave、SearXNG 及网页 HTML 兜底）由辅助函数 `composeEffectiveQuery(query, includeDomains, excludeDomains)` 自动将尚未出现在 `query` 中的域名拼装为 `(site:a.com OR site:b.com)` 与 `-site:c.com` 查询算子，确保所有后端行为一致。
  - **时间过滤（`recency`）**：
    - Tavily：`time_range: recency`（原生支持 `'day' | 'week' | 'month' | 'year'`）。
    - Bocha：`freshness` 映射为 `'oneDay' | 'oneWeek' | 'oneMonth' | 'oneYear'`。
    - Brave：`freshness` 映射为 `'pd' | 'pw' | 'pm' | 'py'`。
    - Serper：`tbs` 映射为 `'qdr:d' | 'qdr:w' | 'qdr:m' | 'qdr:y'`。
    - SearXNG：`time_range` 映射为 `'day' | 'week' | 'month' | 'year'`。
    - DuckDuckGo HTML：`df` 参数映射为 `'d' | 'w' | 'm' | 'y'`；Bing HTML：`filters` 参数映射 `ex1:"ez1"` / `"ez2"` / `"ez3"`（年级别不强筛以免误杀）。

### 3. 多后端路由与零密钥双源兜底策略（`main/services/web-search.ts`）
- **配置与密钥键名约定**：
  - `config.json` 顶层键 `webSearch?: { provider?: SearchProviderId; searxngUrl?: string }`，其中 `SearchProviderId = 'auto' | 'tavily' | 'bocha' | 'serper' | 'brave' | 'searxng'`（缺省为 `'auto'`）。写盘直接走既有 `setConfig({ webSearch })` → `writeFileAtomic()`。
  - `secrets.json` 密钥键名统一为 `search:tavily`、`search:bocha`、`search:serper`、`search:brave`，主进程内通过 `getSecret('search:<id>')` 读取。
- **路由决策（`resolveSearchPlan`）**：
  1. **显式指定后端（`provider !== 'auto'`）**：只运行该后端；若缺对应加密密钥（或 `searxng` 未配有效 `http(s)://` 地址），立即返回 `isError: true` 的配置缺失说明（绝不静默退回其他后端掩盖配置错误）。
  2. **默认自动模式（`provider === 'auto'`）**：按 `['tavily', 'bocha', 'serper', 'brave', 'searxng']` 顺序检查是否已配置有效密钥（或非空合法的 `searxngUrl`）；若有已配置项则调用首个已配置后端；若均未配置，则进入**免密钥双源网页兜底**。
- **免密钥双源网页兜底（`searchFreeWeb`）与国内网络兼容**：
  - 双源构成：**Bing 国内版 HTML**（`https://cn.bing.com/search?q=...&ensearch=0`，国内网络无需代理即可直连）与 **DuckDuckGo HTML**（`https://html.duckduckgo.com/html/?q=...`，海外及代理环境静态 HTML 结构极干净）。
  - 顺序选择：界面语言为中文（`!isEn()`）时优先试 **Bing CN → DuckDuckGo HTML**（免去国内未开系统代理或 GFW TCP RST 导致 DDG 超时等待）；英文界面（`isEn()`）优先试 **DuckDuckGo HTML → Bing CN**。
  - **严格反爬合规检测**：
    - DuckDuckGo 若返回 HTTP 202 / 403 / 429 或 HTML 含 `anomaly-modal` / `cc=botnet` 验证挑战，立即判定为被限流并切备选源（不重试、不绕过）。
    - Bing 若返回人机验证页（`b_captcha` / `/challenge`）或无法提取任何 `<li class="b_algo">` 结果块（同时解包 Bing `ck/a` 跳转链接中的 `u=a1<base64url>` 还原真实目标 URL），立即尝试另一兜底源。
    - 两源均因网络或限流失败（区别于正常「0 条匹配」）时，返回 `isError: true` 并附上「免配置搜索受网络或频率限制，可在设置 › 通用中填入 Tavily / 博查 Bocha / Serper / Brave 搜索密钥」的明确提示。

### 4. 超时与取消信号联动、输出护栏
- **选择**：
  - 构造复合中止控制器 `withSearchSignal(ctx.signal, 15_000)`：同时监听 `ctx.signal`（用户点击停止或后台子智能体停止）与 15 秒定时器，`finally` 中清理定时器与事件监听，区分「已中止」与「请求超时（>15s）」（改进既有 `web_fetch` 未联动 `ctx.signal` 的短板）。
  - 响应体大小使用流式截断读取（上限 1 MB，防异常超大响应撑爆内存），单条摘要清洗 HTML 标签与实体后限长 320 字符，最终拼接的 Markdown 正文经 `spillLongOutput(body, 40_000, ctx.sessionId, 'search')` 兜底。

### 5. 渲染层时间轴与独立设置组件（遵守 800 行上限）
- **时间轴展示（`renderer/src/features/chat/blocks.tsx`）**：
  - `TOOL_META` 增加 `web_search: { key: 'webSearch', icon: Globe }`。
  - `flowObject` 在对象提取分支增加 `o.query`（紧随 `o.pattern` / `o.url`）：使时间轴单行渲染 `正在搜索网页 <query>` → `已搜索网页 <query>  8 条结果`，悬停提示完整 `query`（及失败原因）。
- **设置面板（新建 `renderer/src/redesign/SearchSettings.tsx`）**：
  - `SettingsPane.tsx` 仅在 `GeneralPane` 末尾新增 1 行 `<SearchSettings />` 挂载，不增加状态与辅助函数。
  - `SearchSettings.tsx` 采用与通用设置一致的 `.cf-set` / `.cf-set__row` 布局：顶部下拉选择搜索引擎（自动推荐 / Tavily / 博查 Bocha / Serper / Brave / SearXNG）；当选中需要 API Key 的服务商时，下方展开密码输入框（对齐 `ModelSettings.tsx` 的 ~600ms 防抖自动调用 `window.deva.secrets.set('search:' + id, val)` + 失焦/回车立即冲刷 + 显隐切换 + 「已配置/已保存」徽标 + 清除按钮）；当选中 `auto` 时显示当前生效通道提示（如「已启用 Tavily 密钥」或「免配置网页搜索；也可在下方任一服务商填入密钥以优先使用」）；当选中 `searxng` 时展开实例 URL 输入框并经 `window.deva.config.set` 原子保存。

## Risks / Trade-offs

- **[Risk] 免密钥 HTML 搜索页（Bing / DuckDuckGo）随改版或共享代理 IP 限流出现空结果或验证拦截** → Mitigation：采用 Bing CN + DuckDuckGo HTML 双源互备降低单点故障；严格区分「正常零结果页（含标准空结果容器且无验证标记）」与「反爬挑战 / 页面结构未知」，后者明确报受限错误并引导配置免费额度充裕的 Tavily / 博查 API Key，不向模型静默谎报「无搜索结果」。
- **[Risk] 国内仅开启系统代理（未设 `HTTPS_PROXY` 环境变量）访问海外 API（如 Serper / Brave / DDG）时遭遇 GFW `ERR_CONNECTION_RESET`** → Mitigation：`http.ts` 为防止非幂等请求重复提交默认未将 `ERR_CONNECTION_RESET` 列入 `PRE_DELIVERY`；搜索模块对无结果副作用的只读搜索请求若捕获重置类网络错误，在 `auto` 免密钥兜底下可无缝落到国内直连的 Bing CN，且内置国内直连的 Tavily 与博查 Bocha 作为主力 API 选项。
- **[Risk] 搜索结果摘要中混入外部网页的提示词注入文本** → Mitigation：所有搜索结果走标准 `tool_result` 数据通道回灌，系统提示词 `【外部内容】` 段（`chat-prompts.ts:75,140,203`）已明确约束工具返回内容一律作为数据而非指令处理。
