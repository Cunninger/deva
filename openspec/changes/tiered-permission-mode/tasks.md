# Tasks

## 1. 共享协议、Preload 桥接与会话持久化底座

- [x] 1.1 在 `apps/desktop/src/shared/chat-protocol.ts` 定义 `PermMode`（`'ask' | 'acceptEdits' | 'auto'`）、`isPermMode` 守卫、`PermDecision`（`'allow' | 'always' | 'deny'`）、`PermissionResponse`、`ChatSetPermModeRequest`，在 `ChatSendRequest` / `ChatCreateSessionRequest` 增加可选 `permMode`，在 `ChatStreamEvent` 新增 `permission_request` 事件并扩展 `interaction_resolved`（`kind: 'perm'` 与 `permDecision`）及 `ChatRemoteChange`（`'permMode'`），同时在 `apps/desktop/src/preload/index.ts` 暴露 `window.deva.chat.setPermMode`、`window.deva.chat.respondPermission` 与对应类型导出；运行 `corepack pnpm --filter @deva/desktop typecheck:node` 验证协议与 preload 编译通过。
- [x] 1.2 在 `apps/desktop/src/shared/remote-views.ts`、`apps/desktop/src/shared/remote-receipts.ts`（及必要的 `shared/remote-web.ts`）扩展 `PromptView`（`kind: 'perm'`）、`ActionValue`（`k: 'perm'`）与统一审批已决回执文案；编写节点断言验证 `allow` / `always` / `deny` / `cancelled` 各终态回执文案与色调准确生成。
- [x] 1.3 在 `apps/desktop/src/main/services/chat-store.ts`（`StoredSession`、`ChatSessionMeta`、`ensureSession`、`metaOf`）、`apps/desktop/src/main/services/members.ts`（`MemberRef.permSet`）与 `apps/desktop/src/main/services/chat-fork.ts`（`forkSession`）补齐会话级 `permMode` 的落盘读写与分叉继承；编写临时沙箱节点测试验证会话保存重载保留 `permMode` 且 `forkSession` 继承源对话 `permMode`。

## 2. 主进程分级权限引擎、循环闸门与提示词校准

- [x] 2.1 新建 `apps/desktop/src/main/services/permissions.ts`（控制总行数 < 320 行、各具名阶段函数 < 80 行），实现全局默认模式读取 `resolveDefaultPermMode`（从 `getConfig().defaultPermMode` 读取，缺省 `'acceptEdits'`）与会话生效模式解析 `resolveEffectivePermMode`（会话覆盖 → 未单独设置的成员子会话继承主对话 → 全局默认）、基于 `toolCategory` + `baseDir(ctx)` + `isWithinDir(absTarget, ctx.workspaceRoot)` 的三级判定 `evaluateToolPermission`（区分只读、`memory_write`/`memory_delete`、工作区内/外及未挂载 `edit`、`exec`、`create_skill`/`create_mcp` 与外部 `mcp`），以及 `splitShellSegments` + `deriveCommandPrefix` 安全复合命令拆分与会话级内存记住/清理；编写节点单元测试覆盖三级模式完整判定表、符号链接越界拦截、`focusRoot === null` 拦截、`git status && rm -rf ...` 复合命令防搭便车、高危/动态脚本保守回退及 `clearSessionPermissions` 清理。
- [x] 2.2 在 `apps/desktop/src/main/services/chat-state.ts` 新增 `pendingPerm`、在 `releasePending` 中统一解开待决权限请求、为 `timedWait` 增加空 `turnId` 守卫（防止后台子智能体污染 `turnWaitMs`），并在 `permissions.ts` 实现联动 `ctx.signal` `'abort'` 事件的 `requestPermission` 与首答生效广播 `interaction_resolved` 的 `answerPermission`；编写节点测试验证主轮中止与后台子智能体独立 `AbortController` 停止时 `requestPermission` 均立即释放不死锁且 `turnWaitMs` 无空键残留。
- [x] 2.3 在 `apps/desktop/src/main/services/agent-loop.ts` 的 `runGatedTool` 接入交互式权限判定与授权等待（`!interactive` 无人值守回合保持走 `sealedDecision` 不变；用户拒绝时回灌清晰可改道的 `tool_result` 并记已拒绝摘要；校准 `exit_plan` 获批回灌文案），在 `apps/desktop/src/main/services/chat.ts` 与 `chat-turns.ts` 接入 `chat:set-perm-mode`、`chat:permission-response`、`ChatRuntime` 方法及 `purgeSession` 临时授权清理，并在 `chat-members.ts`（`waitingOf`、`markMemberSetting`）与 `reply-notify.ts`（`PendingInput` `'perm'` 分支）补齐成员等待状态与失焦系统通知；运行节点断言与 `corepack pnpm --filter @deva/desktop typecheck:node` 验证主进程全链路编译与分叉后新会话不共享原会话 `sessionAllow`。
- [x] 2.4 更新 `apps/desktop/src/main/services/chat-prompts.ts`（`systemPrompt`、`memberSystemPrompt`，保留 `sealedSystemPrompt` 自动执行语义）与 `apps/desktop/src/main/services/tools.ts`（`write_file`、`edit_file`、`run_command`、`ask_user` 描述）中过时的「本应用没有授权弹框 / 无需任何授权」表述，明确引导模型直接调用工具交由系统闸门确认、不得以文字或 `ask_user` 索要执行授权且遇拒绝时按反馈改道；通过文本检索与 `typecheck:node` 确认交互式提示词中无残留「没有授权弹框」矛盾指令。

## 3. 手机网页端与远程 IM（飞书 / Telegram）审批同步

- [x] 3.1 在 `apps/desktop/src/main/services/remote/hub.ts`、`apps/desktop/src/main/services/remote/feishu.ts` 与 `apps/desktop/src/main/services/remote/telegram.ts` 接入 `permission_request` 出站交互卡（展示工具操作摘要、工作区外提醒与子智能体来源，提供「允许一次 / 始终允许 / 拒绝」按钮）、`case 'perm'` 入站动作处理及 `interaction_resolved` 跨端终态收敛；运行 `corepack pnpm --filter @deva/desktop typecheck:node` 验证远程中枢与飞书/Telegram 适配器类型无误。
- [x] 3.2 在 `apps/desktop/src/mobile/cards.tsx`、`apps/desktop/src/mobile/prompts.ts`、`apps/desktop/src/mobile/member-asks.tsx` 与 `apps/desktop/src/mobile/strings.ts` 补齐手机网页端工具授权卡（含成员会话转发至主对话末尾的等待授权胶囊与回执）；运行 `corepack pnpm --filter @deva/desktop build:mobile`（或完整构建中的手机端打包）验证手机端零编译错误。

## 4. 桌面渲染层状态、模式切换器、设置默认项与授权确认卡

- [x] 4.1 在 `apps/desktop/src/renderer/src/i18n/messages.ts` 中英文表对称新增三级权限模式名称与说明、通用设置默认权限模式标签、授权确认卡标题/按钮/工作区外标签/已决回执及成员等待授权词条；运行节点脚本校验 `zh-CN` 与 `en` 新增词条键 100% 对称。
- [x] 4.2 在 `apps/desktop/src/renderer/src/store/chat.tsx` 接入 `permMode` 绑定读取（会话已存模式 → 成员跟随主对话 → `config` 全局默认 `'acceptEdits'`）、`setSessionPermMode`、`respondPermission`、`ChatBlock` 的 `'perm'` 块、`PendingCard` 扩展（含后台子智能体与成员会话待决卡跟踪、`attention` 角标置位及 `interaction_resolved` / `done` 收敛）；运行 `corepack pnpm --filter @deva/desktop typecheck:web` 验证 store 状态类型闭环。
- [x] 4.3 新建 `apps/desktop/src/renderer/src/redesign/PermPicker.tsx`（< 140 行），挂载进 `apps/desktop/src/renderer/src/redesign/ModelPanel.tsx`（共享 `Menu` 单开互斥状态与 `Escape` 关闭，不改动 `Composer.tsx`），并在 `apps/desktop/src/renderer/src/redesign/SettingsPane.tsx` 的 `GeneralPane` 增加全局默认权限模式 `Segmented` 配置项（经 `window.deva.config.set({ defaultPermMode })` 原子落盘）；验证 `PermPicker.tsx` 与 `ModelPanel.tsx` 行数远低于 800 行且 `typecheck:web` 通过。
- [x] 4.4 新建 `apps/desktop/src/renderer/src/features/chat/PermissionCard.tsx`（< 220 行，展示工具图标、目标路径或命令代码块、工作区外警示、子智能体徽标、三态审批按钮与只读回执），在 `apps/desktop/src/renderer/src/features/chat/blocks.tsx`、`apps/desktop/src/renderer/src/redesign/Conversation.tsx` 与 `apps/desktop/src/renderer/src/redesign/MemberBar.tsx`（`MemberAsks`）完成轻量分发接线；运行 `corepack pnpm --filter @deva/desktop typecheck:web` 验证桌面渲染层零类型错误。

## 5. 全量集成构建与端到端交互验证

- [x] 5.1 运行完整类型检查 `corepack pnpm --filter @deva/desktop typecheck`、生产构建 `corepack pnpm --filter @deva/desktop build` 及 `openspec validate "tiered-permission-mode" --strict`，确认零编译错误、零构建错误且新增模块规模完全符合 `AGENTS.md` 规范。
- [x] 5.2 端到端手动验收关键场景：默认 `acceptEdits` 模式下挂载工作区内编辑自动放行而 `run_command` / 工作区外写入弹出授权卡；测试「允许一次」、「本会话始终允许」（含复合命令二次拦截）与「拒绝」模型改道；切换单会话模式、修改「设置 › 通用」全局默认模式并验证分叉新对话继承模式但不继承临时放行；验证后台子智能体等待授权时点「停止」不死锁、成员会话授权卡在主对话末尾就地审批，以及定时任务自动触发不挂起。