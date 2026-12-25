# Tasks

## 1. 共享协议与持久化字段

- [x] 1.1 在 `apps/desktop/src/shared/chat-protocol.ts` 新增 `ChatGenerateTitleRequest`、`ChatGenerateTitleResponse` 及失败原因联合类型，并在 `apps/desktop/src/preload/index.ts` 的 `window.deva.chat` 暴露 `generateTitle` 方法；验证 `pnpm --filter @deva/desktop typecheck:node` 无协议类型错误。
- [x] 1.2 在 `apps/desktop/src/main/services/chat-store.ts` 的 `StoredSession` 新增可选字段 `titleSource?: 'derived' | 'ai' | 'user'`（兼容缺省的旧会话文件，不修改 `_index.json` 的 `ChatSessionMeta`）；验证已有会话读写逻辑通过 `typecheck:node`。

## 2. 主进程 AI 标题生成服务模块

- [x] 2.1 新建 `apps/desktop/src/main/services/chat-title.ts`，实现对话纯文本摘录 `extractTitleTranscript`（基于 `displayOf(session)` 跳过通知与大段工具输出、长对话取首轮与最近两轮并截断至约 3000 字）和输出清洗 `cleanGeneratedTitle`（去除 `<think>` 块、多行取首行、剥离前缀与包裹引号/标点、按 `TITLE_MAX` 截断）；用脚本或节点单测验证中英文清洗、空值、超长截断及纯附件消息兜底行为。
- [x] 2.2 在 `apps/desktop/src/main/services/chat-title.ts` 实现 `buildTitlePrompt`、`requestTitleFromModel`（经 `streamChat` 调用，不传 `temperature`、`maxTokens: 512`、25 秒超时控制）与按 `sessionId` 管理的并发取消 `cancelTitleGeneration`；确认新请求可中止同会话旧请求且不会误删新条目。
- [x] 2.3 在 `apps/desktop/src/main/services/chat-title.ts` 实现 `scheduleAutoTitle(sessionId, model)` 与 `generateSessionTitle(sessionId)`：自动路径写回前二次校验会话存在且 `titleSource === 'derived'`，失败静默保留原标题；手动路径按 `resolveModelRefOrNull(session.model) ?? resolveDefaultModel()` 解析模型，覆盖标题并置 `titleSource = 'ai'`；两者均保持 `updatedAt` 不变、经 `saveProject()` 原子落盘并调用 `publishSessionsChanged()`。验证 `pnpm --filter @deva/desktop typecheck:node` 通过。

## 3. 主进程回合与 IPC 接线

- [x] 3.1 在 `apps/desktop/src/main/services/chat-turns.ts` 轻量接线：首轮通过 `deriveTitle` 派生初始标题时同步标记 `session.titleSource = 'derived'`；在 `runTurn` 正常收尾处（非成员 `parentId`、非定时任务 `schedule`、非 `aborted`/`error`、非 `continues`、非 `shuttingDown`）调用 `scheduleAutoTitle(sessionId, turnModel)`；确认不增加大文件业务逻辑并检查 `typecheck:node`。
- [x] 3.2 在 `apps/desktop/src/main/services/chat.ts` 轻量接线：注册 `chat:generate-title` IPC 转调 `generateSessionTitle`；在 `chat:rename-session` 中非空重命名置 `titleSource = 'user'` 并取消在途生成、留空恢复默认标题置 `titleSource = 'derived'`；在删除会话路径调用 `cancelTitleGeneration(sessionId)`；验证 `typecheck:node` 通过。

## 4. 桌面渲染层右键菜单与交互反馈

- [x] 4.1 在 `apps/desktop/src/renderer/src/i18n/messages.ts` 补充中英文词条（右键菜单「AI 生成标题」/「Generate title」、生成中禁用提示，以及无模型/无可用内容/生成失败的 toast 文案）；确认中英文键完全对称。
- [x] 4.2 在 `apps/desktop/src/renderer/src/store/chat.tsx` 新增 `generateSessionTitle(id)` 动作（归入 `useChatActions`）及正在生成标题的会话集合状态（防重复点击、成功后即时更新本地 session 标题），在 `Rail.tsx` 的未归档对话右键菜单紧邻「重命名」添加「AI 生成标题」入口（`Sparkles` 图标，生成中禁用），并在 `ChatFirstShell.tsx` 接入回调与失败 toast 提示；验证 `pnpm --filter @deva/desktop typecheck:web` 通过。
- [x] 4.3 补齐自动与手动路径统一的标题生成状态广播（`chat:title-generating`）及侧边栏对话行生成中扫光与新标题落定动效（`redesign.css` 含 `prefers-reduced-motion` 适配）；验证 `typecheck` 与 `build` 通过。

## 5. 集成校验

- [x] 5.1 运行完整类型检查与桌面构建：`pnpm typecheck` 与 `pnpm build`，确认全部零报错通过。
- [x] 5.2 手工端到端核验关键场景：新对话首轮正常回复后自动替换标题且列表顺序不变；自动生成前手动重命名不被覆盖；右键点击「AI 生成标题」可重新生成且失败时有 toast 提示；成员会话、定时任务会话与历史旧对话不会自动改名。
