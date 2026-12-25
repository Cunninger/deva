# Proposal

## Why

目前 Deva 提供了检查点回滚（`/rewind` 与右键「回到此处」），但回滚是破坏性地截断当前对话历史，用户无法在不丢失现有对话脉络的前提下从中间某一轮探索另一条追问或实现方案。引入非破坏性的对话分叉（Conversation Fork）能力及直观的分支图标与来源跳转提示，让用户可以从任意历史轮次或整段对话一键派生独立分支对话、清晰辨识分支血缘并快速回溯源对话，满足多方案对比与分支试错的高频需求。

## What Changes

- **In Scope（本次变更范围）**：
  - **多入口非破坏性分叉（含消息悬停快捷操作栏）**：
    - 助手回复底部的**悬停快捷操作栏**（`ConvMessage.tsx` + `ForkWidgets.tsx`）：已完成（非流式）的助手消息底部提供轻量化图标操作栏，包含「复制回复」（`Copy` 切换 `Check` 反馈，复制可见回复文本；无可见文本时不展示复制按钮）与普通主对话下的「从此处分叉」（`GitBranch` 图标，按当前轮闭区间 `0 .. k` 分叉并切换）。
    - **聊天区消息右键菜单**新增「从此处分叉」（`Branch from here`），对命中的第 `k` 轮（0 基）按**闭区间 `0 .. k`** 截取对话上下文（含首轮前前言与第 `k` 轮完整问答及工具结果），创建新分支会话并立即切换过去（输入框保持空白，直接衔接第 `k + 1` 轮）。
    - **左侧边栏对话列表行右键菜单**（`Rail.tsx`）新增「创建分支」（`Fork conversation`），支持对整段对话一键创建完整分支并切换。
    - **输入框斜杠指令**（`Composer.tsx`）新增 `/fork`，对当前对话按完整轮次一键分叉并切换。
  - **分支来源元信息（`forkedFrom`）与两处血缘标识**：
    - 在 `StoredSession` 与会话索引元信息 `ChatSessionMeta` 中持久化可选字段 `forkedFrom?: { sessionId: string; title: string; turn: number }`，记录源会话 ID、源会话标题快照与分叉截点轮下标。
    - **侧边栏对话行分支徽标**（`Rail.tsx` `ThreadRow`）：带 `forkedFrom` 的分支对话在状态图标区展示 `GitBranch` 徽标，悬停提示 `分叉自「<源标题>」`（英文为 `Branched from “<title>”`）。
    - **对话头部来源跳转标签**（`Conversation.tsx` `.cf-conv__head`）：普通主对话存在 `forkedFrom` 时，在头部角色名旁展示紧凑的来源胶囊标签；源会话仍存在时点击直接跳转回源对话，源会话已被删除时降级为只读弱化徽标并提示「源对话已删除 / Source conversation deleted」。
  - **安全门禁与不支持会话拦截**：当源会话处于 `historyLocked(sessionId)`（回合流式生成中、压缩中、回滚中）、为空会话（无任何有效轮次）、属于成员会话（带 `parentId`）或属于定时任务会话（`task-*` / `findTaskBySession`）时，界面隐藏或禁用分叉入口，主进程亦同步校验拒绝。
  - **会话历史切片、压缩边界净化与边车裁剪**：在独立主进程模块中复用 `turnRanges` 定位截点并剔除切片末尾残留的压缩摘要（避免丢失末轮原文及多余压缩分隔线），深拷贝可变消息结构同时保留二进制附件块引用以命中 `media-store` 哈希缓存，按存活 `tool_use` 裁剪 `proposals`、`asks`、`summaries`、`delivered`、`plans`、`autotasks`、`durations`、`background`、`notices`、`todos` 等边车，继承 `personaId`、`focusRoot`、`model`、`effort`、`lastRequestAt`，重置 `archived`、`members`、`checkpoints` 等跨分支不共享状态。
  - **分支命名规则**：默认命名为 `<原标题> · 分支`（英文界面为 `<Title> · Fork`；源标题为空时先从分叉后首条用户消息派生基础标题），避免重复堆叠后缀，按 `TITLE_MAX`（100）截断并标记 `titleSource: 'ai'`，防止下一轮回复完成后后台自动标题生成覆盖分支后缀，同时保留用户手动重命名与右键「AI 生成标题」能力。
  - **跨进程协议与原子切换**：新增 `chat:fork` IPC 接口与渲染层原子切换动作（同步写入 `sessions`、`runtimes` 与 `currentSessionId`，避免异步刷新空窗期触发模型/思考等级默认覆盖层误写），并通过 `publishSessionsChanged()` 同步桌面侧边栏与手机端会话列表。
- **Out of Scope（非目标）**：
  - 分叉仅派生对话上下文与展示边车，**不回滚或拷贝工作区磁盘文件**，也不复制源会话的 `data/checkpoints/<id>/` 文件备份与 `members` 子会话（避免删分支时级联误删源对话成员）。
  - 不构建多级树状分支图谱视图或分支合并功能（仅记录直接父会话 `forkedFrom` 供徽标展示与一键回跳）。
  - 不改动 `apps/relay`、`apps/relay-node` 及手机端独立分叉操作入口（手机端通过既有会话列表同步机制可见新创建的分支对话）。

## Capabilities

### New Capabilities

- `conversation-fork`: 从任意轮次或整段对话非破坏性地创建独立分支会话，涵盖轮次闭区间切片、压缩摘要尾部净化、边车裁剪与属性继承、分支命名防覆盖、`forkedFrom` 来源血缘持久化与徽标/跳转交互、助手消息悬停快捷操作栏，以及聊天区右键、侧边栏右键与 `/fork` 指令交互入口。

### Modified Capabilities

<!-- 无既有主 specs 变更 -->

## Impact

- **受影响包**：仅 `apps/desktop`（`@deva/desktop`）；`apps/relay` 与 `apps/relay-node` 无需改动。
- **跨进程协议边界**：
  - `apps/desktop/src/shared/chat-protocol.ts`：新增 `ForkedFromMeta`、`ChatForkRequest`、`ChatForkError`、`ForkedSessionMeta`、`ChatForkResult` 类型定义。
  - `apps/desktop/src/preload/index.ts`：在 `ChatSessionMeta` 同步声明 `forkedFrom?: ForkedFromMeta`，并在 `window.deva.chat` 暴露 `fork(req)` 方法及转出协议类型。
- **主进程模块**：
  - 新增 `apps/desktop/src/main/services/chat-fork.ts`：封装源会话校验、轮次闭区间切片、尾部压缩摘要剥离、可变消息克隆、边车裁剪、分支标题与 `forkedFrom` 元信息拼装、落盘与 `chat:fork` IPC 注册（遵循 `AGENTS.md` 800 行上限，不在 1023 行的 `chat.ts` 中堆砌逻辑）。
  - 轻量接线：`apps/desktop/src/main/services/chat-store.ts`（在 `StoredSession`、`ChatSessionMeta`、`metaOf` 中增加 `forkedFrom` 字段，并导出 `putSession` 辅助函数复用 `save()` 原子落盘与 `syncCompacted`）、`apps/desktop/src/main/index.ts`（调用 `registerChatForkIpc()`）。
- **渲染层模块**：
  - 新增 `apps/desktop/src/renderer/src/redesign/fork-chat.ts`、`ForkWidgets.tsx` 与 `fork-chat.css`：封装分叉触发钩子、助手消息底部悬停操作栏（复制 + 分叉）、侧边栏分支徽标及对话头部来源跳转胶囊，避免膨胀超过 800 行的 `ChatFirstShell.tsx`、`Conversation.tsx`、`Rail.tsx` 与 `redesign.css`。
  - 轻量接线：`store/chat.tsx`（`SessionMeta` 同步 `forkedFrom`，新增 `forkSession` 原子切换动作）、`ConvMessage.tsx`（已完成助手消息底部挂载悬停操作栏）、`Conversation.tsx`（头部挂载来源胶囊、右键菜单「从此处分叉」与 `Composer` 接线）、`Rail.tsx`（`ThreadRow` 分支徽标与右键菜单「创建分支」）、`Composer.tsx`（`/fork` 斜杠指令）、`i18n/messages.ts`（补齐中英文文案）。
