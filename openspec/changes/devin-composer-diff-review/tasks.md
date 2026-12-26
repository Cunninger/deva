# Tasks: devin-composer-diff-review

## 1. OpenSpec 规范与设计
- [x] 1.1 创建 `devin-composer-diff-review` 变更并编写 `proposal.md`、`specs/composer-diff-review/spec.md`、`design.md`、`tasks.md`
- [x] 1.2 运行 `openspec validate devin-composer-diff-review --strict` 通过校验

## 2. 共享类型、主进程只读接口与 Preload 桥接
- [x] 2.1 新建 `apps/desktop/src/shared/git-review.ts` 并在 `apps/desktop/src/shared/deliverables.ts` 补充 `SessionDeliverableItem`
- [x] 2.2 在 `apps/desktop/src/main/services/git.ts` 导出既有解析与执行函数，新建 `apps/desktop/src/main/services/git-review.ts` 实现 `git:review-summary` 与 `git:review-file-diff`
- [x] 2.3 在 `apps/desktop/src/main/services/deliverables.ts` 抽出 `inspectFile` 并实现 `deliverables:list-session`
- [x] 2.4 在 `apps/desktop/src/main/index.ts` 注册 `registerGitReviewIpc()`，在 `apps/desktop/src/preload/index.ts` 暴露 `reviewSummary`、`reviewFileDiff` 与 `listSession`

## 3. 右栏只读变更与交付审阅面板（Step 2）
- [x] 3.1 新建 `apps/desktop/src/renderer/src/redesign/git-events.ts`，并在 `GitWidget.tsx` 写操作成功后派发事件（不在 `refresh()` 中派发）
- [x] 3.2 扩展 `PreviewContext.tsx` 支持 `changes | preview | sidechat` 三标签状态与无损切换
- [x] 3.3 新建 `WorkspaceDiffPane.tsx` 与 `workspace-diff-pane.css` 实现 Git 只读逐文件 Diff（含无 `HEAD`/未跟踪/二进制）与非 Git 交付物列表
- [x] 3.4 更新 `ArtifactPreviewPane.tsx` 中的 `RightSideDock` 与 `RightDockTabs` 接入三标签 `hidden` 保活共存

## 4. `6px` 内收双层输入框与 Devin 工具栏（Step 1）
- [x] 4.1 在 `apps/desktop/src/renderer/src/i18n/messages.ts` 补充双层变更栏、工具栏 `[/]` 与审阅面板的中英文词条
- [x] 4.2 新建 `ComposerChangesBar.tsx` 与 `devin-composer.css` 实现 Git 摘要 / 交付回退 / 关闭快照记忆与 `6px` 内收双层样式（作用域限定在 `.cf-composer`）
- [x] 4.3 调整 `PermPicker.tsx`、`ModelPanel.tsx`、`ContextRing.tsx` 与 `Composer.tsx` 实现左范围右发送布局、窄屏模型优先截断、高占比橙色圆环与圆形发送/停止按钮

## 5. 验证与收口
- [x] 5.1 运行 `openspec validate devin-composer-diff-review --strict`、`corepack pnpm --filter @deva/desktop typecheck` 与 `corepack pnpm --filter @deva/desktop build`
- [x] 5.2 核对新增/改动文件行数与 `git status` 确保符合 `AGENTS.md` 规范
