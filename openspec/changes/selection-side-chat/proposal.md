# Proposal

## Why

阅读长回复或代码分析时，用户经常只想针对其中某一句话或某一段代码进一步追问。目前 Deva 仅在右键菜单里隐藏了「引用」动作（且追问会直接混入主对话历史、打断当前主线），缺少划词即现的悬浮快捷条与不污染主对话上下文的轻量侧边追问能力。

## What Changes

- **In Scope（本次变更范围）**：
  - 在主对话消息流中划选非空文本后，于选区正上方弹出圆角悬浮胶囊操作条（靠近顶部时自动翻转至下方），提供「添加到对话」与「在侧边聊天中提问」两个按钮。
  - 「添加到对话」：将划选文本转换为 Markdown 引用（代码块选区保留代码围栏与语言），填入主对话输入框顶部的引用条并自动聚焦输入框。
  - 「在侧边聊天中提问」：在主对话区右侧展开独立的「侧边聊天」面板（支持左缘拖拽调宽并记忆宽度、清空当前侧边记录、关闭面板），将划选文本放入侧边输入框的引用条并聚焦。
  - 新增主进程轻量无状态侧边问答流式接口（复用当前主对话模型，自动附带主对话可读文本上下文摘录，支持多轮流式 Markdown 回复与随时中止），不挂载任何工具、不改写主对话历史、侧边会话记录按主对话 `sessionId` 在内存中隔离暂存。
- **Out of Scope（非目标）**：
  - 侧边聊天不挂载文件读写、命令执行、浏览器或 MCP 等 Agent 工具。
  - 侧边聊天记录不做磁盘持久化（重启应用后清空，不写入 `<DEVA_HOME>/data/chats/<id>.json`）。
  - 不改动手机端（`src/mobile`）与中转服务（`apps/relay`、`apps/relay-node`）。

## Capabilities

### New Capabilities

- `selection-side-chat`: 对话文本划词悬浮操作条（「添加到对话」与「在侧边聊天中提问」）及按会话内存隔离的右侧轻量流式侧边追问面板。

### Modified Capabilities

<!-- 无既有主 specs 变更 -->

## Impact

- **受影响包**：仅 `apps/desktop`（`@deva/desktop`）；`apps/relay` 与 `apps/relay-node` 不受影响。
- **跨进程协议边界**：
  - `apps/desktop/src/shared/chat-protocol.ts`：新增侧边聊天流式请求、消息条目与事件类型（`SideChatMessage`、`SideChatAskRequest`、`SideChatStreamEvent`）。
  - `apps/desktop/src/preload/index.ts`：在 `window.deva.chat` 暴露 `sideAsk`、`sideAbort`、`onSideEvent`。
- **主进程模块**：
  - 新增 `apps/desktop/src/main/services/side-chat.ts`：提取主对话可读文本背景、解析当前对话模型、通过 `streamChat()` 执行无工具流式问答并管理请求中止。
  - `apps/desktop/src/main/services/chat.ts`：轻量注册 `chat:side-ask`、`chat:side-abort` IPC 并转发侧边聊天流事件，删除主会话时中止其进行中的侧边请求。
- **渲染层模块**：
  - 新增 `apps/desktop/src/renderer/src/redesign/SelectionToolbar.tsx`：监听对话区文本选区、计算视口夹取坐标、渲染双按钮悬浮胶囊。
  - 新增 `apps/desktop/src/renderer/src/redesign/SideChatPane.tsx` 与 `side-chat.css`：侧边聊天面板（头部清空/关闭、引用条、消息流 `<Markdown />` 渲染、流式停止、左缘拖拽调宽）及按 `sessionId` 内存隔离的状态管理。
  - 轻量接线：`Conversation.tsx`（挂载 `SelectionToolbar`）、`ChatFirstShell.tsx`（组合右侧 `SideChatPane` 列）、`resizable.tsx`（`sideChatWidth` 尺寸夹取与 `layout` 记忆）、`i18n/messages.ts`（中英文文案）。
