# Proposal

## Why

目前 Deva 在创建对话后仅截取首条用户消息的前 30 个字符作为会话标题（`deriveTitle`），当首句是闲聊、贴代码、或仅发附件时，侧边栏列表的标题缺乏辨识度，难以快速回溯历史对话。引入基于对话内容的 AI 标题生成能力，能够在不打断对话的前提下自动给出语义准确的标题，并允许用户随时按当前上下文重新生成。

## What Changes

- **In Scope（本次变更范围）**：
  - 首轮正常回复完成后，对普通主对话在后台静默调用当前对话模型生成简洁标题，替换初始截断标题；生成失败时静默保留原标题。
  - 在 `StoredSession` 中记录标题来源状态（`titleSource`），防止异步自动生成覆盖用户手动重命名的标题，并确保历史对话平滑兼容。
  - 在桌面端侧边栏对话右键菜单新增「AI 生成标题」入口（含中英文文案），支持随时基于对话内容手动生成或重新生成标题，失败时通过 toast 提示。
  - 新增主进程跨进程 IPC 接口 `chat:generate-title` 与独立标题生成服务模块，沿用 `publishSessionsChanged()` 通知桌面侧边栏与手机端列表刷新。
- **Out of Scope（非目标）**：
  - 不在设置页新增标题生成开关、自定义 Prompt 或独立标题模型选择器（先复用当前对话模型轻量落地）。
  - 不改变成员会话（`parentId`）和定时任务会话（`schedule`）的标题规则。
  - 不改动 `apps/relay`、`apps/relay-node` 及手机端 UI 的独立操作入口（手机端仅通过既有会话列表刷新机制同步最新标题）。

## Capabilities

### New Capabilities

- `chat-title-generation`: 基于对话内容自动及手动生成会话标题，包括首轮自动触发、右键手动触发、标题来源锁定防覆盖、文本摘取与输出清洗规则。

### Modified Capabilities

<!-- 无既有主 specs 变更 -->

## Impact

- **受影响包**：仅 `apps/desktop`（`@deva/desktop`）；`apps/relay` 与 `apps/relay-node` 无需改动。
- **跨进程协议边界**：
  - `apps/desktop/src/shared/chat-protocol.ts`：新增 `chat:generate-title` 请求与响应类型。
  - `apps/desktop/src/preload/index.ts`：在 `window.deva.chat` 暴露 `generateTitle`。
- **主进程模块**：
  - 新增 `apps/desktop/src/main/services/chat-title.ts`（核心 Prompt、文本摘要、输出清洗、按会话并发取消与自动/手动入口）。
  - 轻量接线：`chat-store.ts`（`titleSource` 字段与 `deriveTitle` 标记）、`chat-turns.ts`（首轮标记与回复结束后的自动调度）、`chat.ts`（注册 `chat:generate-title` IPC、重命名更新 `titleSource`）。
- **渲染层模块**：
  - `apps/desktop/src/renderer/src/store/chat.tsx`：封装 `generateSessionTitle` 动作并维护单会话生成态。
  - `apps/desktop/src/renderer/src/redesign/Rail.tsx` 与 `ChatFirstShell.tsx`：侧边栏对话右键菜单新增入口与反馈处理。
  - `apps/desktop/src/renderer/src/i18n/messages.ts`：补齐中英文菜单与提示文案。
