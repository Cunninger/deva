# Design: devin-composer-diff-review

## Architecture & Module Boundaries

遵循 `AGENTS.md` 文件规模约束（`git.ts` 1030L、`Composer.tsx` 1034L、`Conversation.tsx` 1168L、`redesign.css` 5891L 均已超过 800 行，不往里堆叠新逻辑与大段 CSS）：

1. **共享类型（`apps/desktop/src/shared/`）**：
   - `git-review.ts`：定义 `GitReviewLetter`、`GitReviewFile`、`GitWorkspaceSummary`，零依赖 `main/`。
   - `deliverables.ts`：补充 `SessionDeliverableItem`。

2. **主进程只读审阅 IPC（`apps/desktop/src/main/services/`）**：
   - `git.ts`：仅新增一行 `export { runGitRaw, parsePorcelainV2, parseUnifiedDiff, diffUntracked, looksBinary }`，不增加功能代码。
   - `git-review.ts`（新建，< 200 行）：
     - `git:review-summary(dir)`：`assertInside(dir)` → `status --porcelain=v2 --branch --untracked-files=all -z` → `rev-parse --show-toplevel` → 按 `rel` 合并 `conflicts` / `staged` / `unstaged` 并用 `insideRootFlags` 批量过滤受信根外路径 → 有 `HEAD` 时走 `diff --numstat --no-renames -z HEAD --`，无 `HEAD` 时叠加 `diff --cached --numstat` 与 `diff --numstat` → 对前 60 个未跟踪且 `<= 2MB` 的文件做二进制检测与行数统计。
     - `git:review-file-diff(dir, filePath, opts)`：`assertInside(dir)` 与 `assertInside(abs)` → 未跟踪直接 `diffUntracked(abs)` → 有 `HEAD` 走 `diff --no-color --no-ext-diff HEAD -- <abs>`，无 `HEAD` 先尝试 `diff --cached` / `diff` 再兜底 `diffUntracked(abs)`。
   - `deliverables.ts`：抽出 `inspectFile(p)`，新增 `deliverables:list-session(sessionId)` 按对话顺序收集 `present_files` 记录并按路径去重（保留最新一次调用的 `toolUseId` 与 `index`，保证预览/打开/定位 IPC 仍走既有受限路径解析）。
   - `index.ts`：在 `registerGitIpc()` 旁调用 `registerGitReviewIpc()`。

3. **预加载桥接（`apps/desktop/src/preload/index.ts`）**：
   - 在 `git` 下新增 `reviewSummary` 与 `reviewFileDiff`；在 `deliverables` 下新增 `listSession`；重导出相关类型。

4. **渲染层状态与保活（`apps/desktop/src/renderer/src/`）**：
   - `redesign/git-events.ts`（新建）：极简发布订阅 `emitGitWorkspaceChanged(root)` / `onGitWorkspaceChanged(fn)`。仅在 `GitWidget.tsx` 写操作成功后派发，严禁放在 `useGitStatus.refresh()` 中以避免递归刷新循环。
   - `features/preview/PreviewContext.tsx`：`RightDockTab` 扩展为 `'changes' | 'preview' | 'sidechat'`；新增 `changesOpen`、`focusedChangeRel`、`openChanges`、`closeChanges`、`toggleChanges`；关闭任一标签时自动回退到其余仍打开的标签。
   - `redesign/WorkspaceDiffPane.tsx` + `workspace-diff-pane.css`（新建）：只读审阅面板，接收 `hidden` 与 `headerLead` 属性；订阅最小范围 `useChatState()`（不订阅 `useChatStream()`）与 `onGitWorkspaceChanged`。
   - `redesign/ArtifactPreviewPane.tsx`：`RightSideDock` 升级为三标签共享槽位，有 ≥2 个标签打开时显示分段切换器，全部标签使用 `hidden` 属性保活。

5. **双层输入框与工具栏（`apps/desktop/src/renderer/src/redesign/`）**：
   - `ComposerChangesBar.tsx` + `devin-composer.css`（新建）：
     - `useComposerChangesSummary` 按 `sessionId`、`focusRoot`、`streaming`（从 `true` 变 `false` 时刷新）及 `onGitWorkspaceChanged` 获取摘要，关闭状态按快照签名记住，快照变化后自动重新显示。
     - `devin-composer.css` 所有样式严格限定在 `.cf-composer` 作用域内，不影响 `.cf-box--task`。
   - `PermPicker.tsx`：导出自包含的 `ComposerPermControl` 放在工具栏左侧作用范围组并设置 `flex-shrink: 0`。
   - `ModelPanel.tsx`：保留 `Model` + `EffortPicker` + `ContextRing`（`ContextRing` 挪到 `EffortPicker` 之后，模型名可收缩省略）。
   - `ContextRing.tsx`：当 `ratio >= 0.55` 时为进度弧加 `is-high` 语义类并着色为警告橙色（`var(--warning)` / `#F58E3A`）。
   - `Composer.tsx`：仅做组合接线——外包 `.cf-devin-shell` 与 `ComposerChangesBar`，把 `+`、`[/]`、`ComposerPermControl`、`Workspace` 放左侧，`ModelPanel` 与圆形 `28×28px` 发送/停止键放右侧。

## Safety & Invariants

- 不涉及会话历史改写，无需修改 `historyLocked()` 逻辑。
- 不涉及配置文件新增写入；右侧面板宽度继续复用既有 `saveLayout({ previewWidth })`。
- `git:review-summary` / `git:review-file-diff` 全部为只读命令且走 `execFile` + `assertInside` / `insideRootFlags`。
- `deliverables:list-session` 只读会话 `delivered` 边车，不暴露任意路径读取能力。
