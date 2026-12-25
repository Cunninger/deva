# Tasks

## 1. 主进程 `web-search` 执行引擎与多源路由实现

- [x] 1.1 新建 `apps/desktop/src/main/services/web-search.ts`，定义 `WEB_SEARCH_TOOL_SPEC`（含必填 `query` 及可选 `max_results` 默认 8、`recency`、`include_domains`、`exclude_domains`）、参数归一化与 `site:` / `-site:` 域名查询拼装 `composeEffectiveQuery`、联动 `ctx.signal` 与 15 秒定时器的中止控制器，以及基于 `spillLongOutput` 的统一编号 Markdown 格式化输出；编写节点测试断言参数裁剪、域名修饰符拼装、空 `query` 报错与 `AbortSignal` 取消行为。
- [x] 1.2 在 `apps/desktop/src/main/services/web-search.ts` 实现 5 类结构化搜索后端适配器（Tavily、Bocha 博查、Serper、Brave Search、自定义地址 SearXNG JSON 接口）及配置/密钥路由决策 `resolveSearchPlan`（从 `getConfig().webSearch` 读模式与 SearXNG URL，从 `getSecret('search:<id>')` 读加密密钥，`auto` 模式按优先级选用已配置后端，显式指定但缺凭据时返回可操作错误提示）；通过模拟 HTTP 响应的节点测试验证各后端请求构造、时效参数映射、响应解析与缺凭据报错。
- [x] 1.3 在 `apps/desktop/src/main/services/web-search.ts` 实现免密钥双源网页搜索兜底（DuckDuckGo HTML 与 Bing 国内版 HTML 解析器、Bing `ck/a` 跳转链接真实 URL 解包、按中英文界面优选首发源与失败互备切换，以及触发反爬挑战/验证码时不绕过并回传配置密钥引导）；通过静态 HTML 样本与受限响应样本的节点测试验证解析结果、真实 URL 还原及反爬挑战合规报错，并确认 `web-search.ts` 总行数与单函数行数符合 `AGENTS.md` 上限。

## 2. 内置工具目录、上下文治理与提示词接线

- [x] 2.1 在 `apps/desktop/src/main/services/tool-catalog.ts` 登记 `web_search: { category: 'read', parallel: true }`，在 `apps/desktop/src/main/services/tools.ts` 的 `fullToolSpecs`（常驻、不进 `DEFERRED`）与 `toolHandlers` 接入 `WEB_SEARCH_TOOL_SPEC` 和 `webSearchTool`，并在 `apps/desktop/src/main/services/tool-results.ts` 的 `CLEARABLE` 集合加入 `'web_search'`；运行节点断言验证 `PARALLEL_READ_TOOLS` 含 `web_search`、子智能体/成员/无人值守排除表均不含 `web_search` 且 `clearStaleToolResults` 可清理历史 `web_search` 大块输出。
- [x] 2.2 在 `apps/desktop/src/main/services/subagents.ts` 的 `READONLY_TOOLS` 加入 `'web_search'` 并更新 `RESEARCH` 子智能体提示词（改写「没有搜索引擎」限制，指导先 `web_search` 检索一手来源再 `web_fetch` 精读），同步在 `apps/desktop/src/main/services/chat-prompts.ts`（`systemPrompt`、`sealedSystemPrompt`）、`apps/desktop/src/main/services/browser/index.ts` 及 `apps/desktop/src/main/services/remote/hub.ts`（`TOOL_HINTS` 新增 `web_search: '正在搜索网页'`）补齐引导与状态文案；运行 `corepack pnpm --filter @deva/desktop typecheck:node` 验证主进程编译零错误且 `buildSubagentTools(RESEARCH)` 包含 `web_search`。

## 3. 桌面时间轴卡片、双语词条与搜索设置界面

- [x] 3.1 在 `apps/desktop/src/renderer/src/i18n/messages.ts` 中英文表对称新增 `chat.tool.webSearch`、`chat.flow.{done,doing,base}.webSearch` 及联网搜索设置相关词条，并在 `apps/desktop/src/renderer/src/features/chat/blocks.tsx` 的 `TOOL_META` 登记 `web_search` 与在 `flowObject` 提取 `args.query`；编写词条对称性校验并运行 `corepack pnpm --filter @deva/desktop typecheck:web` 验证时间轴渲染类型通过。
- [x] 3.2 新建 `apps/desktop/src/renderer/src/redesign/SearchSettings.tsx`（实现搜索引擎选择下拉、`auto` 当前生效通道提示、Tavily / 博查 Bocha / Serper / Brave 的 ~600ms 防抖加密保存 `window.deva.secrets.set('search:<id>', ...)` 与已配置徽标/清除按钮、SearXNG 实例地址原子配置保存），并在 `apps/desktop/src/renderer/src/redesign/SettingsPane.tsx` 的 `GeneralPane` 轻量挂载 `<SearchSettings />`（确认 `SettingsPane.tsx` 无内联状态膨胀）；运行 `corepack pnpm --filter @deva/desktop typecheck:web` 验证设置界面编译通过。

## 4. 集成构建与端到端验证

- [x] 4.1 运行完整类型检查 `corepack pnpm --filter @deva/desktop typecheck` 与生产构建 `corepack pnpm --filter @deva/desktop build`（含主进程、preload、桌面渲染层与手机端），确认零编译与打包错误。
- [x] 4.2 端到端验证关键交互：在未配置任何密钥的默认 `auto` 模式下触发主对话与 `Research` 子智能体调用 `web_search` 返回结果且时间轴显示 `正在搜索网页 / 已搜索网页 <query>  N 条结果`；在「设置 › 通用」切换搜索服务商、保存/清除 API 密钥与 SearXNG 地址后重开设置页状态准确且明文不回显。
