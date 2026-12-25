# Design

## Context

动机与变更边界见 [proposal.md](./proposal.md)，外部可观测行为契约见 [specs/conversation-fork/spec.md](./specs/conversation-fork/spec.md)。

当前 Deva 桌面端与会话历史、持久化及交互入口相关的关键现状与约束如下：
- **单对话单文件持久化（`main/services/chat-store.ts`）**：每条会话存于 `<DEVA_HOME>/data/chats/<id>.json`（底层通过 `writeFileAtomic()` 原子落盘并刷新轻量索引 `_index.json`）；发生过压缩的会话会将 `modelFirst(s.messages)` 之前的消息拆分至 `<id>.compacted-<ts>.jsonl`，但 `getSession(id)` 载入内存时已自动拼接完整 `s.messages` 并经 `hydrateMessages()` 还原图片/PDF 的 base64。
- **内容寻址媒体池（`main/services/media-store.ts`）**：图片与文档落盘时经 `mediaReplacer` 外置为 `<DEVA_HOME>/data/media/<sha256>`（全局跨会话共享，`sweepMedia()` 扫描所有 `.json` 与 `.jsonl` 引用回收），内存块对象到哈希映射缓存在 `WeakMap`（`hashOf`）中。
- **轮次划分（`main/services/chat-history.ts`）**：`turnRanges(messages)` 以真实用户轮起点（含后台通知轮，排除 `tool_result` 回灌、压缩摘要与引擎自愈引导）划分 0 基 `{ start, end }` 区间，与渲染层 `Conversation.tsx` 的 `turnOf` / `groupTurns` 严格对齐。
- **文件规模红线（`AGENTS.md`）**：`main/services/chat.ts`（1023 行）、`preload/index.ts`（1292 行）、`renderer/src/store/chat.tsx`（2617 行）、`Conversation.tsx`（1151 行）、`ChatFirstShell.tsx`（824 行）、`Rail.tsx`（1415 行）、`Composer.tsx`（1031 行）、`redesign.css`（5927 行）均已超过 800 行上限。新增功能与组件必须放入独立新模块，既有大文件仅做最小化声明与挂载接线；跨进程协议类型统一放在 `shared/chat-protocol.ts`；本次变更**不新增或修改任何 Agent 工具**，无需触碰 `tool-catalog.ts`、`tools.ts` 或 `agent-loop.ts` 的 `loopTools`。

## Goals / Non-Goals

**Goals:**
- 以独立主进程服务 `main/services/chat-fork.ts` 与渲染层模块 `renderer/src/redesign/fork-chat.ts` + `ForkWidgets.tsx` + `fork-chat.css` 承载核心实现与 UI 组件，零改动 `chat.ts` 与 `ChatFirstShell.tsx`。
- 严格校验源会话的 `historyLocked(sessionId)`、空轮次与特殊会话（成员 `parentId` / 绑定及独立 `task-*` 定时任务），确保不会读到流式原地追加或悬空 `tool_use` 的半成品中间态。
- 精确处理压缩摘要边界、可变消息深拷贝、二进制块哈希缓存复用、全部 14 项会话边车/属性的裁剪隔离，以及 `forkedFrom` 直接血缘持久化与展示回跳。
- 渲染层单批次同步写入新会话元信息（含 `forkedFrom`）、展示消息与当前会话 ID，消除异步列表刷新前的空白闪烁与模型/思考等级默认覆盖层误写竞态。

**Non-Goals:**
- 不复制 `<DEVA_HOME>/data/checkpoints/<srcId>/` 文件备份 blob（工作区磁盘文件并未随分叉回退，跨分支共享 `lastKnown` 会产生虚假冲突）。
- 不复制 `<DEVA_HOME>/data/tool-results/<srcId>/` 溢出文本文件（旧文本内嵌绝对路径仍可读，若源对话日后被删，模型按既有提示重调工具即可）。
- 不维护多级祖先链或反向「子分支列表」（仅记录单跳 `forkedFrom` 快照，删除源会话无需扫描修改下游分支文件，前端按 `sessions` 是否仍含 `forkedFrom.sessionId` 动态判定可跳转或已删除态）。

## Decisions

### 1. 模块划分与职责边界（遵守 `AGENTS.md` 800 行与 150 行规范）
- **选择**：
  - **主进程 `apps/desktop/src/main/services/chat-fork.ts`**：按阶段拆分为 `validateForkSource`、`sliceMessagesForFork`、`resolveForkTitles` / `buildForkTitle`、`forkSession` 与 `registerChatForkIpc`。在 `main/index.ts` 调用 `registerChatForkIpc()`，**`chat.ts` 零行改动**。
  - **`chat-store.ts` 最小扩展**：在 `StoredSession`、`ChatSessionMeta` 与 `metaOf(s)` 中加入可选字段 `forkedFrom?: ForkedFromMeta`（使 `_index.json` 索引即携带该轻量信息，渲染层列表无需逐个读大文件即可画徽标与头部标签）；导出 `putSession(session: StoredSession): ChatSessionMeta` 复用 `save()` 的 `syncCompacted()` 与 `writeFileAtomic()`。
  - **渲染层钩子与组件拆分**：
    - `renderer/src/redesign/fork-chat.ts`：`useForkConversation()` 钩子（只订阅引用恒定的 `useChatActions`）。
    - `renderer/src/redesign/ForkWidgets.tsx` + `fork-chat.css`：集中实现三处视觉组件——`AssistantActionBar`（已完成助手消息底部的复制与从此处分叉悬停栏）、`ThreadForkBadge`（侧边栏对话行 `GitBranch` 徽标）与 `ForkLineageChip`（对话头部 `分叉自「...」` 可跳转/只读胶囊，内部仅订阅 `useChatState` 与 `useChatActions`，不订高频 `useChatStream`，**`ChatFirstShell.tsx` 零行改动**）。
- **备选方案**：把操作栏、徽标和头部胶囊直接内联进 `ConvMessage.tsx`、`Conversation.tsx`、`Rail.tsx` 与 `redesign.css`。会进一步加剧超 1000 行大文件的体积膨胀，放弃。

### 2. 轮次闭区间切片与尾部压缩摘要剥离（不复用 `deleteTurns`）
- **选择**：
  1. 用 `ranges = turnRanges(src.messages)` 取得全部有效轮次（`ranges.length === 0` 返回 `{ ok: false, error: 'empty' }`）。
  2. 目标轮 `k = req.turn ?? ranges.length - 1`（校验整数且 `0 <= k < ranges.length`，越界返回 `'bad-turn'`）。
  3. 取初始截点 `let cut = ranges[k].end`（天然保留 `ranges[0].start` 之前的前言，以及 `0 .. k` 轮内全部 `tool_use`↔`tool_result` 配对）。
  4. **剥离尾部压缩摘要**：执行 `while (cut > 0 && isCompactionSummary(src.messages[cut - 1])) cut--`。防止后期压缩插在 `ranges[k].end - 1` 处的摘要吞掉第 `k` 轮原文或在对话底部留下孤立压缩分隔线。
  5. 新会话落盘前运行 `repairDanglingToolUses(fork)` 作为崩溃残留数据的防御性自愈。
- **备选方案**：克隆整份 `StoredSession` 后调用 `deleteTurns(fork, [k + 1 .. last])`。因 `deleteTurns` 会保留所有压缩摘要不删，会将概括了 `> k` 轮的未来摘要留在分叉末尾造成上下文穿越，故不采用。

### 3. `historyLocked()` 检查、可变消息深拷贝与媒体 `WeakMap` 复用
- **选择**：
  - **历史锁门禁**：`forkSession` 入口检查 `if (historyLocked(src.id)) return { ok: false, error: 'busy' }`，杜绝与流式回合、手动压缩或回滚的原地 `messages` 改写并发竞态。
  - **选择性深拷贝消息**：对 `[0, cut)` 每条消息新建壳对象与 `content` 数组，结构拷贝 `tool_use.input` 与 `listing`，同时对不可变的 `image` / `document` 块（及 `tool_result.images` 元素）保留原对象引用以 O(1) 命中 `media-store.ts` 的 `hashOf` `WeakMap`。
  - **拆分 JSONL 自动重建**：不拷贝 `src.compacted`（置 `undefined`），交由 `putSession(fork)` → `save(fork.id)` → `syncCompacted(fork)` + `writeFileAtomic()` 自动按新分支的 `modelFirst` 拆分并刷新 `_index.json`。

### 4. `StoredSession` 字段、边车与 `forkedFrom` 处置矩阵
设 `sliced = cloneMessages(src.messages.slice(0, cut))`，`liveUseIds` 为 `sliced` 中出现的全部 `tool_use.id` 集合，`goneUseIds` 为被舍弃尾部 `src.messages.slice(cut)` 中出现的全部 `tool_use.id` 集合：

| 字段 / 外部存储 | 分叉处置策略 | 设计理由 |
| --- | --- | --- |
| `id`, `createdAt`, `updatedAt` | 新 `genId('sess')`，`now = Date.now()` | 独立新会话，排至侧边栏顶部 |
| `title`, `titleSource` | `buildForkTitle(...)`，`titleSource: 'ai'` | 带不重复堆叠的 ` · 分支` / ` · Fork` 后缀；置 `'ai'` 阻止 `scheduleAutoTitle` 静默覆盖后缀 |
| `forkedFrom` | `{ sessionId: src.id, title: originTitle, turn: k }` | 记录直接父会话 ID、清洗后的父会话标题快照（上限 `TITLE_MAX`）与 0 基截点轮下标，随主文件及 `_index.json` 持久化 |
| `personaId`, `focusRoot`, `model`, `effort` | 原值复制（`focusRoot` 非空时 `trustRoot`） | 完整延续源对话的角色身份、工作区挂载、模型与思考等级快照 |
| `lastRequestAt` | 复制 `src.lastRequestAt ?? src.updatedAt` | 保持真实的提示缓存年龄，避免 `clearStaleToolResults` 误判旧对话缓存仍热 |
| `lastInputTokens` | `cut === src.messages.length` 时复制，否则 `undefined` | 截短后旧 token 读数失效，置空后自动回退字符估算 |
| `lastCacheRead`, `lastCacheWrite` | 重置为 `undefined` | 纯观测字段，留待新分支首次请求后实测写入 |
| `archived` | 重置为 `undefined` | 即使从已归档对话创建分支，新分支也作为活跃对话进入主列表 |
| `proposals`, `asks`, `summaries`, `delivered`, `plans`, `autotasks`, `durations` | 按 `liveUseIds` 过滤并浅拷贝记录 | 保留截点内所有卡片终态、工具摘要与 `present_files` 交付路径 |
| `background` | 按 `liveUseIds` 过滤；值为 `'running'` 的转为 `'error'` | 源会话后台子智能体只回调 `src.id`，分支内定格为已中断并补默认摘要 |
| `notices` | 保留 `nt.after <= cut` 的项并浅拷贝 | 保留截点及之前的回合终态提示，丢弃后续轮次提示 |
| `todos`, `todoCancelled`, `todoCancelNote` | `todos` 过滤掉 `goneUseIds`；`todoCancelled` 仅留存活 `listId`；`todoCancelNote` 置 `undefined` | 保留早期压缩覆盖但仍属当前清单的快照；一次性取消提醒仅属源会话 |
| `members`, `parentId` | 均置 `undefined`（且拒绝 `src.parentId` 分叉） | 防止 `deleteSessionAll` 删除分支时级联误删源对话的成员会话 |
| `checkpoints`, `lastKnown`, `baselines`, `restoreNote` | 均置 `undefined` | 检查点 blob 按会话隔离且磁盘文件未回退；分支内既有轮次仍支持「仅对话」回滚 |

### 5. 三处图标与血缘交互细节（`ForkWidgets.tsx` + `fork-chat.css`）
- **(A) 助手消息底部悬停操作栏（`AssistantActionBar`）**：
  - 挂载在 `ConvMessage.tsx` 普通助手消息底部（`!active`，排除流式生成中与轮间压缩分隔提示 `is-compaction`）。
  - **可见文本提取**：优先提取 `splitProcess(msg.blocks, false)?.visible ?? msg.blocks` 中的非空 `text` 块（以 `\n\n` 拼接），避免把折叠「工作过程」里的内部步骤旁白混进用户复制的正文；若 `visible` 无文本但整体 `msg.blocks` 含有非空 `text`（如中途停止的回合），回退提取全部非空 `text` 块；完全无文本（纯工具/空块）时隐藏复制按钮。
  - **防抖动与交互**：操作栏采用固定行高 + `opacity` 显隐（`.cf-msg:hover`、`.cf-msg:focus-within` 显示，`latest` 末条默认微弱半透明常显以便发现，`.cf-msgs__inner.is-selecting` 多选删轮态隐藏），设 `user-select: none` 防止划词选区带入按钮；分叉按钮仅在 `canFork && typeof dataTurn === 'number' && dataTurn >= 0` 时渲染。
- **(B) 侧边栏分支徽标（`ThreadForkBadge`）**：
  - 挂载在 `Rail.tsx` `ThreadRow` 的 `.cf-thread__badges` 中（与 `AlarmClock`、`Globe` 并列，触发条件扩展为 `isTask || tasks.length > 0 || browserPages > 0 || !!session.forkedFrom`），使用 `<GitBranch size={12} />`，悬停 `title` 显示 `分叉自「${session.forkedFrom.title}」` / `Branched from “${session.forkedFrom.title}”`。
- **(C) 对话头部来源跳转胶囊（`ForkLineageChip`）**：
  - 挂载在 `Conversation.tsx` `.cf-conv__head` 普通主对话分支（`!memberView && !taskView`）的角色名按钮 `.cf-idbtn` 旁，显式设置 `-webkit-app-region: no-drag`（避免被标题栏拖拽区吞掉点击）与最大宽度省略号截断。
  - 在 `useChatState().sessions` 中查找 `origin.sessionId`：存在则渲染为可点击 `<button>`，点击调用 `selectSession(origin.sessionId)` 立即跳回父对话（即使父对话已归档也可正常打开查看）；不存在（父对话已被删除）则渲染为弱化 `<span>`，`title` 提示「源对话已删除 / Source conversation deleted」。

### 6. 跨进程 IPC 协议与渲染层原子切换
- **协议定义（`apps/desktop/src/shared/chat-protocol.ts`）**：
  ```ts
  export interface ForkedFromMeta {
    sessionId: string
    title: string
    turn: number
  }

  export interface ForkedSessionMeta {
    id: string
    title: string
    createdAt: number
    updatedAt: number
    personaId?: string
    focusRoot?: string | null
    model?: string
    effort?: EffortLevel
    archived?: boolean
    forkedFrom?: ForkedFromMeta
  }
  ```
- `store/chat.tsx` 的 `forkSession` 在同一 React 更新批次内写入 `res.session`（含 `forkedFrom`）、`displayToMessages(res.messages)` 与 `setCurrent(res.session.id)`，切换后头部来源胶囊与侧边栏分支徽标首帧即刻就绪，无闪烁且不触发默认模型覆盖层误写。

## Risks / Trade-offs

- **[Risk] 源对话后续重命名或被删除后，`forkedFrom.title` 与源对话最新标题不一致** → Mitigation：列表行徽标直接读快照 `forkedFrom.title` 保证离线/源对话已删时仍有可读来源名；头部 `ForkLineageChip` 在源对话仍存活时优先取 `sessions` 中源对话的最新实时 `title`（为空再回退 `forkedFrom.title`），源对话被删后自然回退快照标题并标明已删除，兼顾实时性与断链容错！
- **[Risk] 助手消息底部增加悬停操作栏增加垂直间距或引发滚动高度跳动** → Mitigation：仅在 `!active`（非流式）消息上渲染（不干扰流式 `peakRef` 最小高度锁定），且用固定紧凑行高 + `opacity` 过渡而非 `display: none` 切换，指针移入移出零布局位移。
- **[Risk] 标题栏窄窗口下头部来源胶囊挤压右侧成员栏与系统窗口控制按钮** → Mitigation：`.cf-fork-chip` 设 `min-width: 0; flex-shrink: 1` 与内部标题 `max-width: 180px; text-overflow: ellipsis`，窄窗口下自动优先收缩省略标题文字。
