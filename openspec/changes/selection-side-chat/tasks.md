# Tasks

## 1. 共享协议、Preload 与主进程侧边问答服务

- [x] 1.1 在 `apps/desktop/src/shared/chat-protocol.ts` 定义 `SideChatMessage`、`SideChatAskRequest`、`SideChatStreamEvent` 类型，并在 `apps/desktop/src/preload/index.ts` 的 `window.deva.chat` 暴露 `sideAsk`、`sideAbort`、`onSideEvent`；验证 `corepack pnpm --filter @deva/desktop typecheck:node` 通过。
- [x] 1.2 新建 `apps/desktop/src/main/services/side-chat.ts`，实现主对话可读上下文摘录 `extractSideContext`（基于 `displayOf(session)` 跳过系统通知与工具输出、提取首轮 + 近期轮次纯文本，限约 6000 字）、系统提示词构造、无工具 `streamChat()` 流式问答与按请求/会话中止（`abortSideChat`、`abortSessionSideChats`）；用节点单测脚本验证上下文摘录截断与请求中止逻辑。
- [x] 1.3 在 `apps/desktop/src/main/services/chat.ts` 轻量注册 `chat:side-ask`、`chat:side-abort` IPC，转发 `chat:side-event` 到渲染层窗口，并在 `purgeSession` 删除会话时调用 `abortSessionSideChats(sessionId)`；验证 `typecheck:node` 零报错通过。

## 2. 划词悬浮胶囊（SelectionToolbar）

- [x] 2.1 在 `apps/desktop/src/renderer/src/i18n/messages.ts` 补充划词胶囊与侧边聊天的中英文词条（「添加到对话」/「Add to chat」、「在侧边聊天中提问」/「Ask in side chat」、侧边聊天标题、清空、关闭、输入占位符、无可用模型及错误提示）；确认中英文键完全对称。
- [x] 2.2 新建 `apps/desktop/src/renderer/src/redesign/SelectionToolbar.tsx`（及对应样式），监听 `.cf-msgs` 内的有效文本选区（过滤输入框、交互按钮与多选删除态），实现选区上方居中定位与近顶自动翻转、`onMouseDown` 防失焦，以及滚动/`Escape`/外部点击/右键/切会话自动收起；在 `Conversation.tsx` 挂载该组件并接通「添加到对话」（`onPrefill(quote, true)`）与「在侧边聊天中提问」回调；验证 `typecheck:web` 通过。

## 3. 右侧侧边聊天面板（SideChatPane）与布局集成

- [x] 3.1 在 `apps/desktop/src/renderer/src/redesign/resizable.tsx` 扩展 `Layout.sideChatWidth`（默认 `380`，上下限与主区最小留白夹取 `clampSideChat`），复用 `saveLayout` 原子持久化宽度；验证类型检查通过。
- [x] 3.2 新建 `apps/desktop/src/renderer/src/redesign/SideChatPane.tsx` 与 `side-chat.css`，实现按主对话 `sessionId` 内存隔离的侧边会话状态（消息记录、顶部待发引用条、输入草稿、流式生成与停止、头部清空与关闭、删除主对话同步释放内存）以及复用 `<Markdown />` 的消息气泡渲染与左缘拖拽调宽；验证 `typecheck:web` 通过。
- [x] 3.3 在 `apps/desktop/src/renderer/src/redesign/ChatFirstShell.tsx` 将主对话视图与 `SideChatPane` 并排组合，打通 `Conversation` 的「在侧边聊天中提问」触发链路（展开侧边面板、写入引用条并自动聚焦侧边输入框），确保不遮挡主对话内部的 `.cf-toc` 轮次目录；验证 `typecheck:web` 通过。

## 4. 集成构建与验收

- [x] 4.1 运行全量类型检查与构建：`corepack pnpm --filter @deva/desktop typecheck` 与 `corepack pnpm --filter @deva/desktop build`，确认主进程、预加载、桌面渲染层与手机端全部零报错通过。
- [x] 4.2 端到端实测关键场景：划词弹出双按钮胶囊；点「添加到对话」将文字/代码块填入主输入框引用条；点「在侧边聊天中提问」滑出右侧面板并结合主对话上下文多轮流式问答、可中途停止、可清空/关闭、切换主对话记录互不串台且主对话历史不被污染。
