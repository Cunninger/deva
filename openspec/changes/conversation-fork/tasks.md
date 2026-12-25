# Tasks

## 1. 跨进程协议与会话持久化辅助

- [x] 1.1 在 `apps/desktop/src/shared/chat-protocol.ts` 新增 `ChatForkError`、`ChatForkRequest`、`ForkedSessionMeta`、`ChatForkResult` 类型，并在 `apps/desktop/src/preload/index.ts` 的 `window.deva.chat` 暴露 `fork(req)` 方法并转出类型；运行 `corepack pnpm --filter @deva/desktop typecheck:node` 验证协议与 preload 编译通过。
- [x] 1.2 在 `apps/desktop/src/main/services/chat-store.ts` 新增轻量导出辅助函数 `putSession(session: StoredSession): ChatSessionMeta`（写入 `sessionCache`、调用既有 `save(session.id)` 原子落盘并刷新 `_index.json`，返回 `metaOf(session)`）；运行 `corepack pnpm --filter @deva/desktop typecheck:node` 验证存储层类型无误且文件保持在 800 行以内。
- [x] 1.3 在 `apps/desktop/src/shared/chat-protocol.ts` 新增 `ForkedFromMeta = { sessionId: string; title: string; turn: number }` 并接入 `ForkedSessionMeta`，同步在 `chat-store.ts`（`StoredSession`、`ChatSessionMeta`、`metaOf`）、`preload/index.ts`（`ChatSessionMeta`）与 `renderer/src/store/chat.tsx`（`SessionMeta`）补齐 `forkedFrom?: ForkedFromMeta` 字段；运行 `corepack pnpm --filter @deva/desktop typecheck` 验证跨进程元信息类型对齐。

## 2. 主进程对话分叉服务模块与 IPC 接线

- [x] 2.1 新建 `apps/desktop/src/main/services/chat-fork.ts`，实现源会话门禁校验 `validateForkSource`（拦截会话不存在、成员会话 `parentId`、定时任务会话 `task-*` / `findTaskBySession`、`historyLocked(sessionId)` 忙碌态以及 `turnRanges` 为空的会话）与轮次闭区间切片 `sliceMessagesForFork`（按 `turn ?? lastTurn` 取 `[0, ranges[k].end)`、剥离末尾连续的 `isCompactionSummary`、深拷贝可变消息壳与文本/工具块并保留 `image`/`document` 二进制块引用）；通过脚本或节点断言验证越界轮次、尾部压缩摘要剥离与消息数组修改隔离。
- [x] 2.2 在 `apps/desktop/src/main/services/chat-fork.ts` 实现边车裁剪、属性继承与分支标题生成 `buildForkTitle`（继承 `personaId`、`focusRoot` 并登记 `trustRoot`、`model`、`effort`、`lastRequestAt`，重置 `archived`、`members`、`checkpoints`、`lastKnown`、`baselines`、`restoreNote`、`todoCancelNote`，按 `liveUseIds` 裁剪 `proposals`/`asks`/`summaries`/`delivered`/`plans`/`autotasks`/`durations`/`background` 并将 `'running'` 后台子智能体转为 `'error'`，按 `after <= cut` 过滤 `notices`，按 `goneUseIds` 过滤 `todos` 与 `todoCancelled`，按界面语言生成不重复堆叠的 `<标题> · 分支` / `<Title> · Fork` 且截断至 `TITLE_MAX = 100` 并置 `titleSource = 'ai'`，运行 `repairDanglingToolUses` 后经 `putSession` 落盘并调用 `publishSessionsChanged()`）；通过节点测试覆盖上述全部边车与超长标题截断。
- [x] 2.3 在 `apps/desktop/src/main/services/chat-fork.ts` 导出 `registerChatForkIpc()` 注册 `chat:fork` 处理器，并在 `apps/desktop/src/main/index.ts` 紧随 `registerChatIpc()` 接入调用（确认 `chat.ts` 零改动）；运行 `corepack pnpm --filter @deva/desktop typecheck:node` 验证主进程编译零错误。
- [x] 2.4 在 `apps/desktop/src/main/services/chat-fork.ts` 为新建分支会话写入 `forkedFrom: { sessionId: src.id, title: originTitle, turn: targetTurn }`（源标题为空时回退首轮派生标题并限长 `TITLE_MAX`），确保随 `putSession` 写入会话 JSON 与 `_index.json` 并随 `ChatForkResult.session` 返回；扩展节点单元测试断言 `forkedFrom` 落盘及 `listSessions()` / `metaOf` 读取一致。

## 3. 桌面渲染层状态切换、分叉入口与血缘视觉组件

- [x] 3.1 在 `apps/desktop/src/renderer/src/i18n/messages.ts` 的中英文表对称新增分叉相关词条：聊天区右键「从此处分叉 / Branch from here」、侧边栏右键「创建分支 / Fork conversation」、斜杠指令 `/fork` 描述，以及忙碌/空对话/不支持会话/分叉成功的提示文案；检查中英文键完全一致。
- [x] 3.2 在 `apps/desktop/src/renderer/src/store/chat.tsx` 新增 `forkSession(sessionId: string, turn?: number): Promise<ChatForkResult>` 动作（登记进 `ACTION_KEYS`），成功时在同一同步批次内更新 `sessions`、`runtimes`（经 `displayToMessages` 直接回填展示消息）与 `setCurrent(res.session.id)`，并新建 `apps/desktop/src/renderer/src/redesign/fork-chat.ts` 封装 `useForkConversation()` 钩子（处理调用与错误 toast，确保 `ChatFirstShell.tsx` 零改动）；运行 `corepack pnpm --filter @deva/desktop typecheck:web` 验证状态层与钩子类型通过且不触发默认模型覆盖层误写。
- [x] 3.3 在 `apps/desktop/src/renderer/src/redesign/Conversation.tsx` 的聊天区右键菜单接入「从此处分叉」（`GitBranch` 图标，传入 `ctxMenu.turn`）；在 `Rail.tsx` 的活跃与已归档普通主对话行右键菜单接入「创建分支」（流式生成中 `disabled`，排除 `task-*`）；在 `Composer.tsx` 接入 `/fork` 斜杠指令联想、语法高亮与提交拦截（成员与任务视图下隐藏/拦截）；运行 `corepack pnpm --filter @deva/desktop typecheck:web` 验证渲染层全部通过。
- [x] 3.4 在 `i18n/messages.ts` 对称补齐血缘提示与复制反馈词条（`分叉自「{title}」` / `Branched from “{title}”`、点击跳转提示、「源对话已删除 / Source conversation deleted」、复制回复提示），并新建 `apps/desktop/src/renderer/src/redesign/ForkWidgets.tsx` 与 `fork-chat.css` 实现 `AssistantActionBar`（已完成助手消息悬停复制 + 从此处分叉）、`ThreadForkBadge`（侧边栏分支徽标）与 `ForkLineageChip`（头部来源胶囊：源对话存活可点击跳转、已删降级只读提示）；在 `ConvMessage.tsx`、`Rail.tsx`、`Conversation.tsx` 完成轻量挂载并运行 `corepack pnpm --filter @deva/desktop typecheck` 验证通过。

## 4. 集成验证与构建检查

- [x] 4.1 重新运行节点单元测试套件（含 `forkedFrom` 与双语词条对称校验）、完整类型检查 `corepack pnpm --filter @deva/desktop typecheck` 与生产构建 `corepack pnpm --filter @deva/desktop build`，确认主进程、preload、桌面渲染层与手机端构建全部零错误通过。
- [x] 4.2 端到端验证关键场景：助手消息悬停操作栏复制与一键分叉、聊天区右键「从此处分叉」、侧边栏右键「创建分支」与 `/fork` 指令均工作正常；侧边栏分支徽标与头部来源跳转标签（含源对话已删除时的只读态）显示准确；流式回复中、空对话、成员对话与定时任务对话均正确隐藏或拦截分叉。
