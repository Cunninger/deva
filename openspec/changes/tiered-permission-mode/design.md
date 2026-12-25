# Design

## Context

变更背景与范围见 [proposal.md](./proposal.md)，行为契约见 [specs/tiered-permission-mode/spec.md](./specs/tiered-permission-mode/spec.md)。

当前代码库与恢复分级权限闸门直接相关的现状与架构约束如下：
- **工具分类与闸门锚点已就位**：
  - `main/services/tool-catalog.ts`（107 行）集中维护了 `BuiltinCategory = 'read' | 'edit' | 'exec'`、`PARALLEL_READ_TOOLS`（仅含无副作用只读工具，在 `agent-loop.ts` 预取并发执行）与 `EDIT_TOOLS`；`main/services/tools.ts:529` 的 `toolCategory(name)` 将未填 `category` 的内置工具（`memory_write`、`memory_delete`、`create_skill`、`create_mcp`）与外部 MCP 工具统一归入默认 `'mcp'` 分支。
  - `main/services/fs-guard.ts:118` 仍保留了跟随符号链接做真实路径包含判定的 `isWithinDir(target, dir)`。
  - `main/services/agent-loop.ts:1286` 的 `runGatedTool` 是主对话、成员会话、前后台子智能体及定时任务所有真实工具调用的唯一汇聚闸门（闸门前特判工具集中在 `buildLoopTools` 的 `loopTools` 表中）。
- **多执行面与并发取消特征**：
  - 交互卡挂起链路（`ask_user`、`exit_plan`、`mount_workspace`）通过 `chat-state.ts` 的 `pending*` 表、`timedWait`、`releasePending`、`notifyPending` 与 `chat.ts` 的 `interaction_resolved` 事件实现桌面、手机网页端（`src/mobile/`）、飞书（`remote/feishu.ts`）与 Telegram（`remote/telegram.ts`）同步收敛。
  - 后台子智能体（`subagent-run.ts:333`）以空 `turnId = ''` 和独立的 `AbortController` 在主轮结束后继续运行：用户在 Task 卡上点「停止」时仅触发 `b.controller.abort()`，**不经过**按 `turnId` 检索的 `releasePending(turnId)`。
  - 项目成员子会话（`session.parentId`）以 `interactive: true` 在后台会话运行，其待处理交互卡由渲染层 `store/chat.tsx` 的 `pendingCards[memberSessionId]` 与 `Conversation.tsx` / `MemberBar.tsx` 的 `MemberAsks` 转发到主对话底部处理。
- **`AGENTS.md` 文件与函数规模约束**：
  - `agent-loop.ts`（1,445 行）、`tools.ts`（1,895 行）、`chat.ts`（1,023 行）、`chat-turns.ts`（1,087 行）、`chat-members.ts`（1,091 行）、`remote/hub.ts`（1,370 行）、`Composer.tsx`（1,000+ 行）、`SettingsPane.tsx`（873 行）、`Conversation.tsx`（1,158 行）、`store/chat.tsx`（2,600+ 行）、`blocks.tsx`（2,326 行）均已超过 800 行，**严禁**往这些文件内堆砌权限判定算法或新 UI 组件；核心逻辑与界面必须放入独立新模块，既有大文件仅做最小化表项与单行调用接线。

## Goals / Non-Goals

**Goals:**
- 以独立模块 `main/services/permissions.ts`（< 320 行，各阶段具名函数 < 80 行）、`renderer/src/redesign/PermPicker.tsx`（< 140 行）与 `renderer/src/features/chat/PermissionCard.tsx`（< 220 行）实现完整三级权限闸门，零新增第三方依赖。
- 会话级 `permMode` 与对话模型（`model`）、思考等级（`effort`）采用完全一致的绑定、持久化与分叉继承模型，全局默认 `'acceptEdits'` 经 `writeFileAtomic()` 原子落盘。
- 彻底消除后台子智能体停止死锁、成员后台挂起无感知、远程端（手机/飞书/Telegram）无审批按钮挂起、以及旧提示词声称「无授权弹框」诱导模型文字反问或死循环重试等边界隐患。

**Non-Goals:**
- 不在 `StoredSession` 中新增持久化的权限历史边车（回合结束或重载会话后，历史记录直接展示 `tool_result` 的已执行或已拒绝摘要，与 `mount_request` 一致，杜绝重启后残留点不动的僵尸卡）。
- 不恢复 2026-10-09 移除的硬编码静态路径/命令封锁表，所有受控操作在交互模式下均可由用户明确批准执行。
- 不触碰 `apps/relay` 与 `apps/relay-node`。

## Decisions

### 1. 作用域与持久化模型：会话级 `permMode` + `config.json` 全局默认 `'acceptEdits'`
- **选择**：
  - **协议定义（`shared/chat-protocol.ts`）**：定义 `PermMode = 'ask' | 'acceptEdits' | 'auto'`、`isPermMode(v)` 守卫函数、`PermDecision = 'allow' | 'always' | 'deny'`、`PermissionResponse = { key: string; decision: PermDecision }` 与 `ChatSetPermModeRequest = { sessionId: string; permMode: PermMode }`。
  - **会话与全局解析链（`resolveEffectivePermMode(sessionId)`）**：
    1. 若当前会话 `StoredSession.permMode` 为合法 `PermMode`，直接采用；
    2. 若当前会话是成员子会话（`session.parentId` 存在）且自身未显式设置 `permMode`（`!memberRef?.permSet`），继承主对话的 `resolveEffectivePermMode(session.parentId)`；
    3. 否则回落全局默认 `resolveDefaultPermMode()`——读取 `getConfig().defaultPermMode`，未配置或非法时恒返回出厂默认值 **`'acceptEdits'`**。
  - **原子写盘与 `historyLocked()` 边界说明**：
    - 全局默认模式通过既有 `setConfig({ defaultPermMode })` 写入 `~/.deva/config.json`，内部由 `writeFileAtomic()`（`main/services/atomic-write.ts`）保证崩溃安全。
    - 会话级切换（`chat:set-perm-mode` / `ChatRuntime.setPermMode`）仅更新 `StoredSession.permMode` 与 `ChatSessionMeta.permMode` 并调用 `save(sessionId)`（同样经 `writeFileAtomic()` 写会话 JSON 与 `_index.json`）。因为该操作**不改写 `session.messages` 历史数组**，无需受 `historyLocked(sessionId)` 阻塞——用户甚至可以在长回合运行中途将模式切到 `auto` 或 `ask`，下一步 `runGatedTool` 立即按新模式生效。
    - 对话分叉（`main/services/chat-fork.ts`）属于创建新历史会话的操作，其入口 `validateForkSource` 已前置检查 `historyLocked(src.id)`；`forkSession` 将 `permMode: src.permMode` 拷入 `forked`，而内存态 `sessionAllow` / `sessionAllowExec` 按 `sessionId` 隔离，新分支会话天然从零临时授权开始。
- **备选方案**：恢复旧版 `e9b60d2` 按目录哈希 `projectKey(workspaceRoot)` 存储在 `~/.deva/permissions.json` 的项目级模式。放弃原因：Deva 现已演进为「无项目分桶」的对话优先架构，大量日常对话处于未挂载目录（`focusRoot === null`）状态，若按 `'no-project'` 共享同一个键，一个临时对话切为 `auto` 会意外把所有未挂载对话全部变成 `auto`；按会话绑定 + 全局默认与旁边的模型、思考等级选择器心智完全统一。

### 2. 工具分类映射与三级权限判定矩阵
- **选择**：
  - **`tool-catalog.ts`、`tools.ts` 与 `loopTools` 边界**：
    - `agent-loop.ts` 的 `loopTools`（`tool_search`、`exit_plan`、`todo_write`、`ask_user`、`skill`、`mount_workspace` 及成员协作/任务交接工具）维持在闸门前就地处理不变——它们不产生不受控的文件/进程副作用，或自身就是弹卡请用户拍板。`run_subagent` / `send_to_subagent` 派生外壳本身不弹权限框，子智能体内部的每次真实工具调用都会进入 `runGatedTool` 过闸（零提权后门）。
    - `tool-catalog.ts` 的 `PARALLEL_READ_TOOLS` 仅包含 `category: 'read'` 且 `parallel: true` 的只读工具（含刚加入的 `web_search`），因此在 `runStepTools` 并发预跑阶段绝不会抢先执行任何需要授权的工具。
    - 对未填 `BuiltinCategory` 而落入 `toolCategory(name) === 'mcp'` 的 4 个内置有副作用工具做显式语义区分：`INTERNAL_MEMORY_WRITE_TOOLS = new Set(['memory_write', 'memory_delete'])`（仅写 `~/.deva` 受控记忆层）在 `acceptEdits` 下自动放行、在 `ask` 下询问；`create_skill` 与 `create_mcp`（落盘可执行技能或注册外部进程配置）与已连接外部 `isMcpTool(name)` 一样，在 `ask` 与 `acceptEdits` 下均需确认。未知幻觉工具名（既不在内置 `CATALOG` / `toolHandlers`，也不满足 `isMcpTool(name)`）直接放行进入执行器返回标准「工具不可用/未知工具」错误，避免对模型幻觉出的假工具名弹出授权卡。
  - **路径解析与符号链接安全（`edit` 类）**：
    - 从 `write_file` / `edit_file` 的 `args.path` 提取目标路径，严格复用与 `tools.ts` 落盘同源的 `baseDir(ctx)`（即 `ctx.workspaceRoot ?? ctx.homeDir`）解析为绝对路径 `absTarget`，再调用 `fs-guard.ts` 的 `isWithinDir(absTarget, ctx.workspaceRoot)`（注意第二个参数传 `ctx.workspaceRoot` 而非 `baseDir(ctx)`）。
    - 由此一次性满足两条关键安全语义：① 当会话未挂载工作区（`focusRoot === null`，故 `ctx.workspaceRoot === null`）时，`isWithinDir` 恒返回 `false`，`acceptEdits` 模式下写入角色默认目录或任意系统路径均会请求确认；② 当会话挂载了 `focusRoot` 时，工作区内指向外部目录的符号链接经 `realResolve` 解析后被准确识别为工作区外写入（`outsideWorkspace: true`），在 `acceptEdits` 下照常拦截询问并在卡片上醒目标注。
  - **完整判定表**：

    | 工具类别 / 工具 | `ask`（逐次确认） | `acceptEdits`（自动接受编辑，默认） | `auto`（全自动） |
    | --- | --- | --- | --- |
    | `read`（含 `web_search`、`memory_read`、`present_files`、`propose_agent`、`create_task`）及 `loopTools` | 自动放行 | 自动放行 | 自动放行 |
    | `memory_write`、`memory_delete` | 询问（可本会话记住） | 自动放行 | 自动放行 |
    | `edit`（目标在已挂载 `focusRoot` 内） | 询问（可本会话记住） | 自动放行 | 自动放行 |
    | `edit`（未挂载 `focusRoot` 或目标在 `focusRoot` 外） | 询问（可本会话记住） | 询问（可本会话记住） | 自动放行 |
    | `exec`（`run_command`、`browser`） | 询问（命令按安全前缀记住） | 询问（命令按安全前缀记住） | 自动放行 |
    | `create_skill`、`create_mcp`、外部 `mcp` | 询问（可本会话记住） | 询问（可本会话记住） | 自动放行 |
    | 无人值守回合（`!interactive`） | 走 `sealedDecision`（零弹窗） | 走 `sealedDecision`（零弹窗） | 走 `sealedDecision`（零弹窗） |

### 3. `run_command` 复合命令拆分与安全前缀会话记忆
- **选择**：
  - 内存态维护两张按 `sessionId` 索引的表：`sessionAllow: Map<string, Set<string>>`（存已记住的工具名；跨工作区 `edit` 按 `'edit_outside:' + toolName` 单独记键，避免在 `ask` 模式下点一次工作区内 `write_file` 始终允许后连工作区外写入也静默放行）与 `sessionAllowExec: Map<string, Set<string>>`（存已记住的命令前缀）。
  - 命令拆分与前缀提取（`permissions.ts`）：
    - `splitShellSegments(cmd)`：扫描单双引号与反斜杠转义，若检测到未闭合引号、多行脚本（`\n`）、命令替换（`` ` ``、`$(`）或进程替换（`<(`、`>(`），返回 `null`（标记为复合/动态脚本，不可提取前缀记住：点「本会话始终允许」仅放行本次，不留宽泛白名单）。否则按顶层 `&&`、`||`、`;`、`|`、`&` 拆分为独立子命令段列表。
    - `deriveCommandPrefix(segment)`：剥离前导 `KEY=VALUE` 环境变量后取命令词；若首词属于高危或通用解释器集合（`rm`、`rmdir`、`mv`、`dd`、`mkfs`、`sudo`、`su`、`chmod`、`chown`、`curl`、`wget`、`eval`、`exec`、`sh`、`bash`、`zsh`、`dash`、`fish`、`osascript`、`powershell`、`pwsh`、`cmd`），返回 `null`（永不记住为自动前缀，每次重问）；若首词属于多子命令 CLI（`git`、`pnpm`、`npm`、`npx`、`yarn`、`bun`、`corepack`、`cargo`、`go`、`python`、`python3`、`pip`、`uv`、`pytest`、`vitest`、`jest`、`node`、`tsx`、`tsc`、`openspec`、`docker`、`kubectl`、`gh`）且紧跟非选项子命令词（不以 `-` 开头且不含路径分隔符），取两词前缀（如 `git status`、`pnpm typecheck`），否则对普通单动作工具（如 `ls`、`pwd`、`cat`、`which`）取首词前缀。
    - 命中判定：`splitShellSegments(cmd)` 非空，且**每一段**提取出的规范化命令均以 `sessionAllowExec.get(sessionId)` 中某条已记住前缀开头（词边界匹配：`norm === prefix || norm.startsWith(prefix + ' ')`）。这样记住 `git status` 后跑 `git status -sb` 自动放行，而 `git status && rm -rf build` 因第二段未命中前缀仍被可靠拦截。
  - 会话清理：`chat.ts` 的 `purgeSession(sessionId)` 调用 `clearSessionPermissions(sessionId)` 释放两张表中的对应条目。
- **备选方案**：对 `run_command` 直接按整把工具名记住。放弃原因：一旦用户对一条无害查询命令点选「本会话始终允许」，本会话后续所有破坏性 Shell 命令都将绕过闸门，失去分级保护意义。

### 4. `AbortSignal` 绑定的授权等待、子智能体防死锁与全端状态同步
- **选择**：
  - **等待与防死锁（`requestPermission`）**：
    - 在 `chat-state.ts` 登记 `pendingPerm`（并在 `releasePending(turnId)` 中与 `pendingAsk` / `pendingPlan` / `pendingMount` 一并清理，退出应用 `settleActiveTurns` 时同样解开）。
    - **关键补充**：`requestPermission` 同时在传入的 `ctx.signal` 上注册 `{ once: true }` 的 `'abort'` 监听器——一旦信号触发（无论是主轮 `chat:abort`，还是后台子智能体 `chat:stop-subagent` 触发独立 `b.controller.abort()`），立即从 `pendingPerm` 移除该 `key`、发出 `{ type: 'interaction_resolved', key, kind: 'perm', permDecision: null }` 并以 `'cancel'` 结算 Promise。
    - `chat-state.ts:44` 的 `timedWait(turnId, wait)` 增加 `if (!turnId) return wait`：后台子智能体 `turnId === ''` 时跳过 `turnWaitMs` 累加，避免污染空键。
    - 当 `requestPermission` 返回 `'deny'` 时，`runGatedTool` 不执行工具，记摘要 `'已拒绝'` / `'Denied'`（区别于策略硬拒），并回灌模型清晰的 `tool_result`（`isError: true`，提示用户拒绝了本次操作，请调整方案或向用户说明，勿原样重试）；当返回 `'cancel'`（中止解开）时，顺畅跳出循环交由既有 `fillUnrun` 统一收尾。
  - **桌面与成员转发链路**：
    - `store/chat.tsx`：`ChatBlock` 新增 `{ kind: 'perm'; key: string; toolName: string; args: unknown; target?: string; outsideWorkspace?: boolean; agent?: string; bg?: boolean; decided?: PermDecision | 'cancelled' }`，`PendingCard` 扩展为 `Extract<ChatBlock, { kind: 'ask' | 'plan' | 'mount' | 'perm' }>`。
    - 主对话前台回合或前台子智能体的 `permission_request` 直接嵌入当前助手消息流（子智能体调用附 `agent` 标签浮出，不折叠隐藏在闭合的 Task 卡内）；**后台子智能体（`bg: true`，此时主对话可能已无进行中回合）** 与 **项目成员会话（`session.parentId`）** 的待决权限卡经 `pendingCards` 在对话底部待处理区（`Conversation.tsx` + `MemberBar.tsx` 的 `MemberAsks`）浮现，处理完毕后由 `interaction_resolved` 统一收敛。
    - `chat-members.ts:520` 的 `waitingOf` 增加 `pendingPerm` 检查（汇报「在等用户批准操作」）；`reply-notify.ts` 的 `PendingInput` 增加 `{ kind: 'perm'; toolName: string; summary?: string }`，窗口失焦时弹出系统通知（成员会话点击直达主对话）。
  - **手机端网页与远程 IM 适配器同步**：
    - `shared/remote-views.ts`：`PromptView` 新增 `kind: 'perm'`（含 `toolName`、`summary`、`detail?`、`outsideWorkspace?`、`agent?`、`state: 'open' | PermDecision | 'cancelled'`），`ActionValue` 新增 `{ k: 'perm'; key: string; d: PermDecision }`；`shared/remote-receipts.ts` 补齐 `perm` 已决回执文案。
    - `remote/hub.ts`：监听 `permission_request` 调用 `openPrompt` 推送至关注私聊 / 已配对私聊，并将回合状态置为 `'waiting'`；`handleAction` 处理 `case 'perm'` 转调 `rt.respondPermission`；`applyResolution` 收到 `interaction_resolved (kind === 'perm')` 更新远程卡片为终态并恢复回合状态。
    - `mobile/cards.tsx`、`mobile/prompts.ts`、`mobile/member-asks.tsx`、`remote/feishu.ts`、`remote/telegram.ts`：各自补齐 `perm` 卡片渲染与三枚动作按钮（「允许一次」、「始终允许」、「拒绝」）。

### 5. 模块化 UI 组件与提示词校准（遵守 `AGENTS.md` 规范）
- **输入框切换器 `renderer/src/redesign/PermPicker.tsx`**：
  - 挂载于 `ModelPanel.tsx`（现仅 114 行）内部，扩展 `type Menu = 'context' | 'model' | 'effort' | 'perm'`，共享同一遮罩层与 `Escape` 关闭逻辑，`Composer.tsx` 无需改动任何一行。
  - 贴片使用紧凑图标（`ask` → `ShieldQuestion`，`acceptEdits` → `ShieldCheck`，`auto` → `Zap`；为节省工具条横向空间，可像 `EffortPicker` 一样在默认 `acceptEdits` 态仅展示盾牌图标或简短标签，在 `ask` / `auto` 态展示图标 + 档位标签并对 `auto` 着色提醒），上弹菜单展示三级模式标题、说明与当前勾选态，点击调用 `useChatActions().setSessionPermMode(mode)`。
- **授权确认卡 `renderer/src/features/chat/PermissionCard.tsx`**：
  - 按工具种类提炼高可读性预览：`write_file` / `edit_file` 显示目标路径（及「工作区外」警示徽标）与变更行数/片段摘要；`run_command` 显示待执行命令代码块与可选 `description`；`browser` / `mcp` / `create_*` / `memory_*` 显示动作名与关键参数摘要；若带 `agent` 则在卡头显示子智能体来源胶囊。
  - 底部提供「拒绝」、「本会话始终允许」、「允许一次」（主按钮）三枚按钮，响应后即时乐观切换为单行已决回执。
- **设置页默认项**：在 `SettingsPane.tsx` 的 `GeneralPane` 增加「默认权限模式」行（复用既有 `Segmented` 组件读写 `window.deva.config`，改动不超过 20 行）。
- **系统提示词与工具描述校准（`chat-prompts.ts`、`tools.ts`、`agent-loop.ts`）**：
  - 修改 `chat-prompts.ts` 中 `systemPrompt`（`【执行与安全边界】`、`【决策与澄清】`）与 `memberSystemPrompt`（`【执行与安全边界】`），以及 `tools.ts` 中 `write_file`、`edit_file`、`run_command`、`ask_user` 的描述文本：删除「本应用没有授权弹框 / 无需任何授权 / 命令不受任何限制」表述，改为说明「需要授权的操作在调用时由系统自动弹出确认卡，切勿用文字或 `ask_user` 征求执行授权；若用户拒绝了某次操作，请依据拒绝结果调整做法，不要原样重复重试」。
  - `sealedSystemPrompt` 面向无人值守定时任务，保留「自动执行中工具无需授权、无法向用户提问」的准确表述。
  - `agent-loop.ts` 中 `exit_plan` 获批回灌文本去掉「（写入/执行无需再征求授权）」，改为「现在请按已批准的计划开始执行」，保持计划审阅与工具权限闸门职责正交。

## Risks / Trade-offs

- **[Risk] 旧用户升级后从原先无限制放行变为默认 `acceptEdits`，首次执行 `run_command` 或写未挂载目录时会看到授权确认卡** → Mitigation：`acceptEdits` 对已挂载项目内的所有常规代码编辑与记忆更新完全静默无感；对于终端命令提供一键「本会话始终允许」（按安全命令前缀记住，如 `pnpm test`、`git status`），偏好旧版体验的用户也可在输入框一键将当前对话切为 `auto` 或在「设置 › 通用」将全局默认设为 `auto`。
- **[Risk] 后台子智能体在主对话空闲（`streaming === false`）时触发 `permission_request`，若卡片只追加在旧历史气泡内会导致用户在底部看不见** → Mitigation：后台子智能体（`bg: true`）触发的待决权限卡同步纳入 `pendingCards[sessionId]`，当其不处于当前活动流式末尾时，复用主对话底部待处理区的浮现机制（并置位左侧会话列表 `attention` 角标与失焦系统通知），确保用户无论在当前会话还是切到了别的会话都能一眼看到并操作。
- **[Risk] Shell 命令语法变体繁多，正则/字符级命令拆分可能遇到含引号、子 Shell 或换行脚本的复杂命令** → Mitigation：命令拆分器采取**保守降级（fail-closed to ask）**原则——凡含换行、命令替换 `$()` / `` ` ``、进程替换、高危动词或未闭合引号的命令一律不生成自动放行前缀（「本会话始终允许」退化为仅放行当次），宁可下次再问一次，绝不误放行注入段。