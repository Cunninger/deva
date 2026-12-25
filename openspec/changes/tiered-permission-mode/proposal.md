# Proposal

## Why

自 2026-10-09 移除旧版安全限制与权限闸门后，Deva 在所有交互式对话中对文件写入、跨工作区修改、Shell 命令执行、内置浏览器交互及外部 MCP 工具调用一律无条件自动放行，既缺少防止误改工作区外文件或误跑破坏性命令的安全护栏，也浪费了 `tool-catalog.ts` 已维护完整的 `read` / `edit` / `exec` 分类基础设施。基于现有工具分类体系恢复可切换的**三级权限模式开关**（`ask` 逐次确认 / `acceptEdits` 自动接受编辑 / `auto` 全自动，出厂默认 `acceptEdits`），可在不牺牲熟练用户「全自动」效率的前提下，为日常编码、多智能体协作与远程控机提供清晰可控的安全闸门。

## What Changes

- **In Scope（本次变更范围）**：
  - **三级权限模式（`PermMode`）与基于 `tool-catalog.ts` 的分级判定引擎（`main/services/permissions.ts`）**：
    - 定义 `PermMode = 'ask' | 'acceptEdits' | 'auto'`，出厂全局默认模式为 **`'acceptEdits'`**（自动接受工作区内编辑）：
      1. **`'ask'`（逐次确认）**：`read` 类工具（如 `read_file`、`list_dir`、`glob`、`grep`、`web_fetch`、`web_search`、`memory_read` 等）及闸门前循环控制工具自动放行；`edit`（`write_file`、`edit_file`）、`exec`（`run_command`、`browser`）、`memory_write`、`memory_delete`、`create_skill`、`create_mcp` 以及外部 `mcp` 工具调用均暂停循环弹出授权确认卡，支持 **「允许一次」**、**「本会话始终允许」** 与 **「拒绝」** 三种决策。
      2. **`'acceptEdits'`（自动接受编辑，出厂默认）**：`read` 类工具、目标路径落在当前对话已挂载工作区 `focusRoot` 内的 `edit` 工具（经 `fs-guard.ts` 的 `isWithinDir(target, focusRoot)` 跟随符号链接做真实路径校验），以及 Deva 内部记忆维护工具 `memory_write` / `memory_delete` 自动放行；未挂载工作区（`focusRoot === null`）或目标落在 `focusRoot` 之外的 `edit` 调用、`exec`（`run_command`、`browser`）、`create_skill` / `create_mcp` 以及外部 `mcp` 工具调用均弹出授权确认卡。
      3. **`'auto'`（全自动）**：所有工具调用直接自动放行、零弹窗，完整保留无摩擦全自动执行体验。
    - 支持内存态会话级授权记忆（`sessionAllow`）：用户选择「本会话始终允许」时，对当前会话记住该工具（`run_command` 按安全的命令前缀粒度记住，其余工具按工具名记住），随会话删除（`purgeSession`）或应用重启自动清空，绝不跨会话泄漏。
  - **会话级绑定、分叉继承与全局默认持久化**：
    - 与对话的模型（`model`）和思考等级（`effort`）保持一致的会话级绑定心智：在 `StoredSession` 与 `ChatSessionMeta` 新增可选 `permMode?: PermMode`（未显式设置时回落全局默认模式；成员子会话未单独设置时跟随所属主对话的生效权限模式），并在对话分叉（`main/services/chat-fork.ts`）时继承源会话的 `permMode`，同时**不继承**内存态的会话级临时放行记录（`sessionAllow`）与挂起授权请求。
    - 在 `~/.deva/config.json` 持久化全局默认权限模式（缺省为 `'acceptEdits'`，经 `setConfig()` → `writeFileAtomic()` 原子落盘），并在「设置 › 通用」中提供全局默认权限模式切换项；聊天输入框切模式时立即更新本会话 `permMode` 落库。
  - **多执行面安全闭环（子智能体、项目成员、无人值守定时任务、手机端与远程 IM）**：
    - **前台与后台子智能体（`depth > 0`）**：子智能体的受控工具调用同样经过 `runGatedTool` 权限闸门并携带子智能体标识浮出确认卡；等待授权请求直接绑定当前执行的 `ctx.signal`（`AbortSignal`）监听自动解锁，确保**单独停止后台子智能体**或中止主轮时绝不死锁，且后台子智能体（`turnId === ''`）等待授权时不污染 `turnWaitMs`。
    - **项目成员会话（`parentId`）**：成员后台回合触发授权确认时，像 `ask` / `plan` / `mount` 一样自动转发至主对话末尾的 `MemberAsks` 胶囊与展开卡片（并在 `member_status` 与失焦系统通知中反映等待授权状态），用户无需点进成员独立工作记录即可当场审批。
    - **无人值守定时任务（`interactive === false`）**：保持现有「创建时授权、触发时零交互」的密封执行路径（`sealedDecision`），不受交互式 `PermMode` 阻塞，绝不在无人值守后台挂起等待弹窗。
    - **跨端协同（桌面、手机网页端、飞书、Telegram）**：扩展 `ChatStreamEvent`（`permission_request` 及 `interaction_resolved` 的 `'perm'` 分支）与远程 `PromptView` / `ActionValue`，支持在桌面端、手机端 Web UI、飞书卡片与 Telegram 内联按钮上查看待批工具摘要并一键做出「允许一次 / 本会话始终允许 / 拒绝」决议；先到达的答复生效，其余各端收到 `interaction_resolved` 后同步收起为已决回执。
  - **模块化界面组件（严格遵守 `AGENTS.md` 800 行上限）与提示词校准**：
    - 新建 `renderer/src/redesign/PermPicker.tsx`，挂载于输入框工具条 `ModelPanel.tsx`（现仅 114 行）中与上下文圆环、模型、思考等级并排且共享单开互斥浮层，零侵入 1,000+ 行的 `Composer.tsx`。
    - 新建 `renderer/src/features/chat/PermissionCard.tsx`，封装内联及成员转发态的工具授权确认卡（展示工具类型、目标文件路径或命令预览、子智能体来源标签及三态操作按钮与已决回执）。
    - 更新 `main/services/chat-prompts.ts` 与 `main/services/tools.ts` 中自 2026-10-09 残留的「本应用没有授权弹框 / 无需任何授权」硬编码表述，明确告知模型：需要授权的操作由系统自动弹出确认卡，模型切勿用纯文本或 `ask_user` 询问「是否允许执行」，若用户拒绝授权则按拒绝结果调整方案、切勿原样死循环重试。
- **Out of Scope（非目标）**：
  - 不恢复 2026-10-09 已明确移除的硬编码敏感目录黑名单（如 `~/.ssh`、`.git` 静态硬拦截）或固定危险命令硬拒绝表——本次恢复的是由用户自主掌控的三级交互式权限闸门，而非不可跨越的静态硬编码封锁。
  - 不把待决的权限请求（`pendingPerm`）作为永久历史边车重建为可点击按钮（同 `mount_request`：会话重载或回合结束后，历史中已决或未执行的调用均由对应工具节点的执行结果与摘要如实呈现，不留点不动的「僵尸授权卡」）。
  - 不修改中转服务 `apps/relay` 与 `apps/relay-node`（手机端加密信封透传远程视图协议，中转层无感知）。
  - 不新增任何第三方 npm 依赖。

## Capabilities

### New Capabilities

- `tiered-permission-mode`: 基于工具目录分类的三级权限模式（`ask` / `acceptEdits` / `auto`）判定与会话级记住机制、会话级模式绑定与分叉继承、全局默认模式原子配置、输入框模式切换器与内联/成员转发授权确认卡、前后台子智能体中止防死锁、无人值守密封执行隔离，以及手机端与飞书/Telegram 远程审批同步。

### Modified Capabilities

<!-- 无既有主 specs 变更 -->

## Impact

- **受影响包**：仅 `apps/desktop`（`@deva/desktop`，含主进程、preload、桌面渲染层与内建手机端 `src/mobile`）；`apps/relay` 与 `apps/relay-node` 无改动。
- **跨进程协议与 Preload 边界**：
  - `apps/desktop/src/shared/chat-protocol.ts`：新增 `PermMode`、`PermDecision`（`'allow' | 'always' | 'deny'`）、`PermissionResponse`、`ChatSetPermModeRequest`；在 `ChatSendRequest` / `ChatCreateSessionRequest` 支持可选 `permMode`；在 `ChatStreamEvent` 新增 `permission_request` 事件并扩展 `interaction_resolved` 的 `'perm'` 分支；在 `ChatRemoteChange` 扩展 `'permMode'` 跨端变更同步。
  - `apps/desktop/src/shared/remote-views.ts`、`shared/remote-web.ts`、`shared/remote-receipts.ts`：扩展 `PromptView`（`kind: 'perm'`）、`ActionValue`（`k: 'perm'`）与统一审批回执文案。
  - `apps/desktop/src/preload/index.ts`：暴露 `window.deva.chat.setPermMode(req)` 与 `window.deva.chat.respondPermission(res)` 并导出对应协议类型（全局默认模式直接复用既有 `window.deva.config.getSync/set`）。
- **主进程模块**：
  - 新增 `apps/desktop/src/main/services/permissions.ts`：权限模式解析（会话覆盖 → 主对话继承 → 全局 `config.json` 默认 `'acceptEdits'`）、基于 `toolCategory` + `isWithinDir` 的三级判定、`run_command` 安全前缀推导与会话级 `sessionAllow` 记忆、绑定 `AbortSignal` 的 `requestPermission` 挂起/唤醒与 `answerPermission` 决议广播。
  - 轻量接线：`agent-loop.ts`（`runGatedTool` 接入权限判定与授权等待，更新 `exit_plan` 获批提示文案）、`chat-state.ts`（`pendingPerm` 与 `releasePending` / `timedWait` 空 `turnId` 保护）、`chat-store.ts` & `chat-fork.ts`（`StoredSession.permMode` / `ChatSessionMeta.permMode` 持久化与分叉继承）、`chat.ts` & `chat-turns.ts`（`chat:set-perm-mode`、`chat:permission-response`、`ChatRuntime.respondPermission` / `setPermMode`、`purgeSession` 清理会话级临时授权）、`chat-members.ts` & `reply-notify.ts`（成员等待授权状态与系统通知文案）、`chat-prompts.ts` & `tools.ts`（清理「无授权弹框」过时描述）、`remote/hub.ts`、`remote/feishu.ts`、`remote/telegram.ts`（远程授权卡片推送与动作处理）。
- **桌面与手机端渲染模块**：
  - 新增 `apps/desktop/src/renderer/src/redesign/PermPicker.tsx`（挂载于 `ModelPanel.tsx`）与 `apps/desktop/src/renderer/src/features/chat/PermissionCard.tsx`。
  - 轻量接线：`ModelPanel.tsx`、`SettingsPane.tsx`（通用设置默认权限模式项）、`store/chat.tsx`（`perm` 块与 `pendingCards`、`setSessionPermMode`、`respondPermission`）、`features/chat/blocks.tsx`、`redesign/Conversation.tsx` & `redesign/MemberBar.tsx`（`MemberAsks` 成员授权转发）、`mobile/cards.tsx`、`mobile/prompts.ts`、`mobile/member-asks.tsx` 及 `i18n/messages.ts` / `mobile/strings.ts`。