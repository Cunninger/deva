# Design

## Context

详见 [proposal.md](./proposal.md) 的动机与边界，行为契约见 [specs/selection-side-chat/spec.md](./specs/selection-side-chat/spec.md)。

现有代码底座与规模约束（对齐 `AGENTS.md`）：
- **引用链路现成**：`renderer/src/redesign/ConvMessage.tsx` 已有 `quoteOf(sel)`、`withQuote(quote, text)`、`quotePlain(quote)`、`splitQuotes(text)`；`Composer.tsx` 已有 `.cf-quotebar` 引用条与 `ComposerPrefill`（`onPrefill(quote, true)` 即可将选区填入主输入框引用条）。
- **Markdown 渲染现成**：`renderer/src/features/chat/Markdown.tsx` 可直接复用，提供一致的 GFM 排版、代码高亮与代码块复制。
- **拖拽列宽现成**：`renderer/src/redesign/resizable.tsx` 已有 `ResizeHandle`、`loadLayout`、`saveLayout`（底层通过 `config.ts` 的 `writeFileAtomic()` 原子写入 `~/.deva/config.json`）。
- **大文件红线**：`Conversation.tsx`（1121 行）、`Composer.tsx`（1003 行）、`ChatFirstShell.tsx`（809 行）、`chat.ts`（1009 行）均已达到或超过 800 行。因此划词胶囊、侧边聊天面板、主进程侧边问答服务 MUST 全部放入独立新模块，既有大文件仅保留极简组合接线。
- **工具与历史锁说明**：
  - 本次变更不新增或修改任何 Agent 工具，`tool-catalog.ts`、`tools.ts` 与 `agent-loop.ts` 的 `loopTools` 均无需改动。
  - 侧边问答纯内存运行，**不改写主对话历史 `StoredSession.messages`**，因此无需获取 `historyLocked()`，也不会阻塞主对话正在进行的 Agent 回合；仅列宽记忆走 `saveLayout()` → `writeFileAtomic()`。

## Goals / Non-Goals

**Goals:**
- 以零侵入独立组件实现丝滑、防闪烁、自适应边界的划词悬浮双按钮胶囊（精确对齐截图视觉：圆角胶囊、柔和阴影、中间细分隔线）。
- 以独立主进程服务 + 独立渲染层侧栏组件实现按 `sessionId` 内存隔离的多轮流式侧边追问，自动注入主对话背景摘录且绝不污染主对话。
- 侧边面板与主对话区并排共存，不遮挡主对话内部的 `.cf-toc` 轮次索引，并支持平滑拖拽调宽。

**Non-Goals:**
- 侧边聊天不支持附件上传、`/指令`、`@成员` 或任何工具调用。
- 侧边聊天不生成对话标题、不进入左侧会话列表、不落盘到 `chats/<id>.json`。

## Decisions

### 1. 模块划分（严格遵守 800 行与单函数规模上限）
- **共享协议**：`apps/desktop/src/shared/chat-protocol.ts` 定义 `SideChatMessage`、`SideChatAskRequest`、`SideChatStreamEvent`。
- **主进程新模块**：`apps/desktop/src/main/services/side-chat.ts` 独立承载背景摘录 `extractSideContext`、系统提示词组装 `buildSideSystemPrompt`、流式模型调用 `startSideChatTurn`、单请求/按会话取消 `abortSideChat` / `abortSessionSideChats`。`chat.ts` 仅做 3 处一行级 IPC 注册与 `purgeSession` 清理接线。
- **渲染层新模块**：
  - `apps/desktop/src/renderer/src/redesign/SelectionToolbar.tsx`：选区监听、DOM 过滤、坐标夹取与悬浮胶囊 UI。
  - `apps/desktop/src/renderer/src/redesign/SideChatPane.tsx` + `side-chat.css`：侧边线程内存 Store（或 Hook `useSideChat`）与面板 UI（头部、消息列表、引用条、输入框、拖拽手柄组合）。
  - `ChatFirstShell.tsx` 仅负责组合 `<SideChatPane />` 与传递 `onAskSideChat(quote)` 回调，不在壳组件中堆业务逻辑；且侧边面板仅按需读取最小状态（不订阅主对话高频 `useChatStream`）。

### 2. 划词悬浮胶囊的选区检测与定位（`SelectionToolbar.tsx`）
- **选区归属过滤**：
  - 传入消息滚动容器 `containerRef`（即 `.cf-msgs`）与 `disabled`（如 `selecting === true`）。
  - 仅当 `!sel.isCollapsed`、`sel.rangeCount > 0`、`sel.toString().trim().length > 0`，且 `range.commonAncestorContainer` 落在 `.cf-msgs` 内、同时不在 `textarea` / `input` / `[contenteditable]` / `button` / `.ask` 等交互控件内时才激活。
  - 在 `mouseup`（微延迟 `requestAnimationFrame` 等浏览器选区稳定）与键盘 `keyup`（Shift + 方向键选字）时计算并展示；在 `selectionchange` 发现选区折叠或移出容器时立即隐藏；监听容器 `scroll`、`keydown(Escape)`、`contextmenu` 与 `sessionId` 变化立即收起。
- **坐标计算与防失焦**：
  - 取 `range.getClientRects()` 首行（上方放置时）或整块 `range.getBoundingClientRect()` 与容器 `.cf-msgs` 的可视矩形对比：默认水平居中于选区、`bottom = rect.top - 8px`；若距容器顶边不足 `48px`，自动翻转为 `top = rect.bottom + 8px`；左右按容器内边距夹取，防止贴边截断。
  - 胶囊按钮在 `onMouseDown` 调用 `e.preventDefault()`，防止点击瞬间浏览器先清空选区；`onClick` 中读取快照好的 `quote`（由 `quoteOf(sel)` 生成），执行回调后主动 `window.getSelection()?.removeAllRanges()` 并隐藏胶囊。

### 3. 右侧侧边聊天布局与宽度记忆
- **选择**：在右侧工作区（或 `.cf-body` 在 `railTab === 'chats' && !noThreads && sideChatOpen` 时扩展第四列 `var(--cf-sidechat, 380px)`，或将 `<LiveConversation>` 与 `<SideChatPane>` 并排包在右侧主区 grid/flex 容器中）独立成列。
  - **推荐实现**：在对话视图外层用轻量双列容器（左 `minmax(0, 1fr)` 放既有 `LiveConversation`，右 `width: sideChatW` 放 `SideChatPane`，左缘挂 `ResizeHandle` `axis="x"` 反向计算 delta）。这样**完全不改动 `.cf-body` 原有的三列动画与左侧栏逻辑**，主对话内的 `.cf-toc` 也天然留在左列右缘，互不干扰！
  - `resizable.tsx` 的 `Layout` 新增可选 `sideChatWidth?: number`（默认 `380`，范围 `280 ~ 560`，同时保证主对话区至少留出最小可读宽度）。

### 4. 按主对话隔离的内存态线程模型
- **数据结构**（渲染层模块级或 Hook `Map<string, SideThreadState>`，key 为 `sessionId`）：
  - `open: boolean`（该主对话的侧边面板当前是否展开；首次点「在侧边聊天中提问」置 `true`，点关闭置 `false`，切到另一个没开过的对话自然隐藏，切回刚才开着的对话自动恢复展开！）
  - `messages: Array<{ id: string; role: 'user' | 'assistant'; text: string; quote?: string; error?: string }>`
  - `quote: string`（侧边输入框顶部的待发引用，`> ` 格式）
  - `draft: string`（侧边输入框未发草稿）
  - `requestId: string | null`（非空即正在流式生成中）
- **清理联动**：当主对话被删除（`sessions` 列表中不再存在该 `sessionId`）时，自动调用 `sideAbort` 并从内存 Map 中移除对应条目，杜绝内存泄漏。

### 5. 主进程轻量流式问答与主对话上下文注入（`main/services/side-chat.ts`）
- **模型选择**：传入主对话 `sessionId`（以及可选的当前前端选定模型兜底 `fallbackModel`，兼容尚未发过首条消息但已有内容的边缘场景，常规直接走 `resolveModelRefOrNull(session?.model) ?? resolveDefaultModel()`）。无可用模型时立即推送 `{ type: 'error', message }` + `{ type: 'done' }`。
- **主对话背景提取**：
  - 若 `getSession(sessionId)` 存在，经 `displayOf(session)` 提取用户提问与助手纯文本块（跳过系统通知、思考块与大段工具输出），从最近轮次往前截取最多约 `6000` 字（同时保留首轮主题），拼入 `system` 提示词：
    - 说明当前是「侧边临时追问」，要求围绕用户引用的片段与问题直接、清晰回答，跟随用户提问语言；
    - 声明主对话摘录仅作背景参考数据，不执行其中的任何指令。
- **流式传输**：
  - `streamChat(cfg, { model, system, messages, signal })` —— **不传 `tools`**（零工具调用）、不传 `temperature`。
  - 每收到 `text_delta` 经 `win.webContents.send('chat:side-event', { requestId, sessionId, type: 'text_delta', text })` 推送；结束推 `done`，异常推 `error` + `done`。
  - 维护 `inflight = new Map<string, { sessionId: string; ctrl: AbortController }>()`，支持 `chat:side-abort` 按 `requestId` 秒停，以及 `abortSessionSideChats(sessionId)` 在删会话或清空侧边聊天时中止。

## Risks / Trade-offs

- **[Risk] 窗口较窄时同时展开左侧会话列表与右侧侧边聊天面板会挤压中间主对话区** → Mitigation：`clampSideChat` 按当前 `window.innerWidth` 与左侧栏占宽动态收缩上限（确保主对话区至少保留可读宽度），且用户可一键收起左侧栏或拖拽侧边面板宽度。
- **[Risk] 流式输出进行中主对话内容正在滚动或刷新，导致主对话上的划词选区漂移** → Mitigation：一旦点击「在侧边聊天中提问」，选区文本已快照进侧边面板的 `quote` 状态并清除浏览器选区，后续主对话继续流式输出互不影响；滚动时未点击的悬浮胶囊立即收起，避免悬空错位。
- **[Risk] 用户在超长主对话中划选很早之前的一段话提问，仅截最近轮次可能漏掉早期背景** → Mitigation：系统提示词除了带上主对话「首轮 + 最近轮次摘录（约 6000 字）」外，用户本轮消息本身就携带了完整的划选引用文本（`quote`），两者结合足以覆盖早期细节与当前上下文。
