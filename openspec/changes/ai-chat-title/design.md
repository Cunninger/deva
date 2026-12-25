# Design

## Context

详见 [proposal.md](./proposal.md) 的背景与范围，行为契约见 [specs/chat-title-generation/spec.md](./specs/chat-title-generation/spec.md)。

当前 Deva 桌面端的标题机制分布在以下位置：
- `apps/desktop/src/main/services/chat-turns.ts`（已超 1000 行）：首轮发消息时若 `!session.title`，直接以 `deriveTitle(text)` 截断前 30 字写入并落盘。
- `apps/desktop/src/main/services/chat.ts`（近 1000 行）：处理 `chat:rename-session`（最大长度 `TITLE_MAX = 100`，不改 `updatedAt`，落盘后调用 `publishSessionsChanged()` 通知桌面侧边栏与手机端刷新）。
- `apps/desktop/src/main/services/chat-store.ts`：`StoredSession` 持久化于 `<DEVA_HOME>/data/chats/<id>.json`，底层通过 `writeFileAtomic()` 原子落盘，并维护 `_index.json`。
- `apps/desktop/src/main/services/git.ts` 与 `memory-consolidate.ts`：已有成熟的主进程后台一次性调用 `streamChat()` 范式（主进程解密凭据、独立超时控制、不传 `temperature` 防新版 Claude 400、留足 `maxTokens` 兼容带 thinking 的网关）。

架构约束（对齐 `AGENTS.md`）：
- `chat-turns.ts` 与 `chat.ts` 均已超过 800 行，新增标题生成逻辑必须独立建新模块，不在大文件中堆积业务代码。
- 跨进程协议类型统一放在 `apps/desktop/src/shared/chat-protocol.ts`。
- 本次变更不新增或修改 Agent 工具，不涉及 `tool-catalog.ts`、`tools.ts` 或 `agent-loop.ts` 的 `loopTools`。
- 本次变更只修改会话元信息（`title`、`titleSource`），**不改写会话历史 `messages`**，因此不需要经过 `historyLocked()` 检查，也不会阻塞对话回合；落盘复用既有 `saveProject()`（底层使用 `writeFileAtomic()`）。

## Goals / Non-Goals

**Goals:**
- 以独立主进程服务模块 `apps/desktop/src/main/services/chat-title.ts` 封装自动与手动标题生成的全部核心逻辑（摘录、Prompt、流式调用、清洗、按会话并发取消）。
- 通过最小化状态字段 `titleSource` 彻底解决“异步自动生成覆盖用户手改标题”和“老对话被意外改名”两类边界问题。
- 复用现有 `publishSessionsChanged()` 与 `resolveModelRefOrNull` / `resolveDefaultModel`，实现桌面侧边栏与手机端自动同步且零额外配置。

**Non-Goals:**
- 不引入标题流式打字机动画（标题很短，直接完成后原子替换即可，避免频繁广播列表刷新）。
- 不修改 `_index.json` 的 `ChatSessionMeta` 结构（`titleSource` 仅在主进程判定使用，无需下发渲染层）。
- 不在设置页增加独立标题模型、开关或自定义 Prompt 配置。

## Decisions

### 1. 模块划分：新增 `main/services/chat-title.ts`
- **选择**：新建 `apps/desktop/src/main/services/chat-title.ts`，内部按阶段拆分为具名函数：`extractTitleTranscript`（摘录对话文本）、`buildTitlePrompt`（构造系统与用户提示词）、`cleanGeneratedTitle`（单行清洗与截断）、`requestTitleFromModel`（`streamChat` 调用与超时中止）、`scheduleAutoTitle`（自动后台调度）、`generateSessionTitle`（手动 IPC 入口）、`cancelTitleGeneration`（删会话或新请求时取消）。
- **接线点**：
  - `chat-turns.ts`：首轮派生标题时同步设置 `session.titleSource = 'derived'`；`runTurn` 正常收尾处调用 `scheduleAutoTitle(sessionId, turnModel)`（仅当非成员、非定时任务、非出错/中止、非 `continues`、非 `shuttingDown`）。
  - `chat.ts`：`chat:rename-session` 写非空标题置 `titleSource = 'user'`、清空恢复默认标题置 `titleSource = 'derived'`；注册 `chat:generate-title` IPC 转调 `generateSessionTitle`；删除会话时调用 `cancelTitleGeneration(sessionId)`。
- **备选方案**：直接把逻辑写进 `chat-turns.ts` 和 `chat.ts`。因两文件均超 800 行，违反 `AGENTS.md` 规范，放弃。

### 2. 标题来源标记与防覆盖：`StoredSession.titleSource`
- **选择**：在 `StoredSession` 增加可选字段 `titleSource?: 'derived' | 'ai' | 'user'`。
  - 首轮由 `deriveTitle()` 生成初始标题时写入 `'derived'`。
  - 仅 `session.titleSource === 'derived'` 时才允许后台自动生成并写回；自动生成返回后写盘前二次检查 `getSession(sessionId)` 存在且 `session.titleSource === 'derived'`，确认无误才覆盖 `session.title` 并将 `titleSource` 置为 `'ai'`。
  - 用户手动重命名非空标题 → 置 `'user'`，并主动调用 `cancelTitleGeneration(sessionId)` 取消进行中的自动生成。
  - 用户清空重命名恢复默认标题 → 置 `'derived'`。
  - 手动触发「AI 生成标题」→ 无视当前 `titleSource`（允许重生成），取消旧请求，成功后写入新标题并将 `titleSource` 置为 `'ai'`。
  - 历史老对话缺省 `undefined` → 永不触发自动改名，但允许右键手动生成。
- **备选方案**：在自动生成启动时拍一张 `expectedTitle` 快照、写回前比对字符串是否相等。虽能防简单改名，但无法区分“首轮出错后下一轮是否需要补生成”以及“历史老对话”，引入 `titleSource` 语义更清晰且完全向后兼容。

### 3. 对话文本摘录策略
- **选择**：复用 `displayOf(session)` 将底层 `Message[]` 转为展示消息列表，过滤掉 `notify` 类系统通知消息，仅提取用户文本（纯附件消息回退附件文件名）与助手的 `text` 展示块（忽略 `thinking`、工具调用细节、`todolist` 与图片二进制）。
  - 当轮次较少（如首轮自动生成）时，包含全部可读消息。
  - 当轮次较多（如对长对话手动重新生成）时，优先保留首轮（第 1 组用户+助手）与最近 2 组用户+助手消息；单条内容做截断，总输入字符预算控制在约 3000 字以内。
- **备选方案**：直接序列化原始 `session.messages`。原始消息包含大量 `tool_result`、系统提醒块和媒体占位，噪声大且浪费 token，放弃。

### 4. 模型解析与 `streamChat` 参数约定
- **选择**：
  - 自动路径：直接使用本轮 `runTurn` 已经解析好的 `turnModel`（即 `ChatModelConfig`），避免重复查配置。
  - 手动路径：通过 `resolveModelRefOrNull(session.model) ?? resolveDefaultModel()` 解析；找不到任何可用模型时返回 `{ ok: false, reason: 'no-model' }`。
  - 调用参数：复用 `streamChat()`，**不传 `temperature`**（兼容新版 Claude 等弃用该参数的模型），设置 `maxTokens: 512`（为可能默认开启 thinking 的中转网关留足输出空间），25 秒超时（`AbortController`）。
  - 并发控制：模块内维护 `Map<string, AbortController>`（key 为 `sessionId`），每个会话同时至多一个在途标题请求；新手动请求、重命名或删除会话均会先 `abort()` 旧请求，再经引用比对防止旧请求的 `finally` 误删新请求条目。

### 5. 标题清洗规则
- **选择**：`cleanGeneratedTitle(raw: string)` 按顺序执行：
  1. 去除可能残留的 `<think>...</think>` 块（兼容部分网关把思考文本混入正文的场景）。
  2. 按换行切分，取第一个非空行。
  3. 去除常见前缀（如 `标题：`、`Title:`、`# `、`* `、`- `）。
  4. 剥离成对包裹的引号或书名号（`""`、`''`、`「」`、`『』`、`《》`、`【】`、`` `` ``）。
  5. 压缩多余空白，去掉句末标点（`。`、`.`、`!`、`！`、`?`、`？`、`;`、`；`、`:`、`：`），按 `TITLE_MAX`（100）截断。
  6. 若清洗结果为空字符串，则视为生成失败（自动路径静默放弃，手动路径返回失败提示）。

### 6. 跨进程协议与渲染层交互
- **共享协议**（`apps/desktop/src/shared/chat-protocol.ts`）：
  - `ChatGenerateTitleRequest`: `{ sessionId: string }`
  - `ChatGenerateTitleResponse`: `{ ok: true; title: string } | { ok: false; reason: 'not-found' | 'no-content' | 'no-model' | 'aborted' | 'error'; message?: string }`
  - `ChatTitleGeneratingEvent`: `{ sessionId: string; generating: boolean; updated?: boolean }`（通过 `chat-bus.ts` 与 `chat:title-generating` 推送给渲染层，统一驱动自动与手动路径的生成中/落定动效）
- **Preload**（`apps/desktop/src/preload/index.ts`）：在 `window.deva.chat` 新增 `generateTitle(req)` 与 `onTitleGenerating(cb)`。
- **渲染层**：
  - `store/chat.tsx`：新增 `generateSessionTitle(id)` 动作（放入 `useChatActions`），订阅 `onTitleGenerating` 维护 `titleGeneratingIds` 与短暂的 `titleJustUpdatedIds`（700ms 定时清理），成功后本地即时更新对应 session 的 `title` 消除视觉延迟。
  - `Rail.tsx` & `redesign.css`：在未归档对话右键菜单中紧邻「重命名」添加「AI 生成标题」（`Sparkles` 图标，生成中禁用）；对话行标题在生成中显示星芒呼吸与流光扫光，落定时执行淡入上浮高光过渡（支持 `prefers-reduced-motion`）。
  - `ChatFirstShell.tsx`：仅负责把 `generateSessionTitle` 接到 `Rail` 并在手动调用失败时通过现有 `toast.show` 展示本地化错误原因（不堆积复杂逻辑）。
  - `i18n/messages.ts`：补齐中英文词条（菜单标签、生成中提示、无可用模型/无内容/生成失败的 toast 文案）。

## Risks / Trade-offs

- **[Risk] 某些中转网关或推理模型响应较慢或默认消耗大量 thinking token 导致空输出或超时** → Mitigation：留足 `maxTokens: 512`（若实际测试仍偏紧可调至 `1024`）、25 秒超时控制，自动路径静默降级保留截断标题，手动路径清晰 toast 提示用户重试。
- **[Risk] 标题更新异步写盘时恰好与正在进行的新一轮 `saveProject` 并发** → Mitigation：主进程中 `getSession(sessionId)` 返回同一份内存缓存 `StoredSession` 对象引用，且只修改 `title` / `titleSource` 两个标量字段，与 `messages` 正文互不冲突，`saveProject` 底层经 `writeFileAtomic()` 原子替换文件，不会写坏 JSON。
- **[Risk] 首轮仅发图片或文件附件且助手回复很短，模型可参考信息有限** → Mitigation：摘录时在无文本的用户消息中保留附件文件名，结合助手回复内容共同生成；若仍无法提取任何有效文本，则跳过自动生成或手动返回 `no-content`。
- **[Risk] 自动生成会增加一次额外的轻量化模型调用** → Mitigation：仅在普通主对话首轮正常回复后触发一次（不随后续轮次重复触发），输入严格截断在 ~3000 字内，成本可控。
