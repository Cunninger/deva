# Proposal: Devin 式双层变更输入框与右栏同屏只读审阅

## Why

当前 Deva 的对话输入区是单层矩形框，挂载 Git 仓库并完成改动后，用户需要点开分支菜单再进提交弹窗才能知道改了多少文件，无法在准备继续提要求的位置一眼看到改动规模、也无法在主对话旁同屏逐文件核对差异。同时，工具栏右侧拥挤、左侧缺少显式斜杠指令入口，窄屏下模型名容易挤占权限档位。

参照用户提供的 `Devin-UI.zip` 实机拆解，先以稳健的「三步渐进」方式落地第 1+2 步：**6px 内收双层变更输入框 + 左范围右发送工具栏 + 右栏同屏只读逐文件 Diff / 交付审阅**，不触动现有窗口外壳、侧边栏与设置页，风险最小、收益最直接。

## In Scope

- **双层变更输入框（Step 1）**：
  - 主对话输入框最大宽度调整为 `724px`，外层灰底圆角框（`18px`）以 `6px` 内边距包裹白底输入卡（`13px`）。
  - 上沿摘要条（`ComposerChangesBar`）：Git 仓库且有未提交改动时显示「工作区 · N 个文件 `+X −Y`」，提供「查看变更 / 收起变更」与关闭当前快照按钮；非 Git 或未挂载目录但本会话有交付文件时，回退显示「已交付 · N 个文件」、可选「快速预览」、「查看交付 / 收起交付」与关闭按钮。
  - 工具栏重组：左侧集中作用范围（`+` 附件、`[/]` 斜杠命令、盾牌权限档位、工作区/Git 分支）；右侧集中发出方式（模型与思考等级优先截断、上下文圆环移至模型之后且占用 ≥55% 时呈橙色、固定 `28×28px` 圆形发送/停止按钮）。
- **右栏同屏只读审阅（Step 2）**：
  - 复用现有右侧共享槽位 `RightSideDock`（`PreviewContext` 扩展为 `changes | preview | sidechat` 三标签无损共存，使用 `hidden` 保活）。
  - 新增 `WorkspaceDiffPane`：Git 仓库模式默认仅列文件、按需懒加载工作区相对 `HEAD`（兼容无 `HEAD` 的首提交前仓库与未跟踪文件）的只读统一 diff，明确提示提交/回退保留在 Git 菜单防误触；非 Git 模式展示本会话全部交付文件并支持预览/打开/定位。
  - 通过轻量事件总线 `git-events.ts` 在 `GitWidget` 写操作成功后通知摘要栏与审阅面板刷新。

## Out of Scope

- 第 3 步的 L 型哑光灰外框、`268px` 按工作区分组会话栏、`Properties` 列表设置浮层、无外卡对话排版、右边缘回合刻度优化与 `Preferences` 设置页。
- 在右侧审阅栏内提供暂存、取消暂存、提交、丢弃等写操作（全部继续留在 `GitWidget` 菜单中）。
- 引入文件监听或定时轮询 Git 状态（沿用现有 `git.ts` 原则：仅在挂载、流式回合结束、Git 写操作后、手动刷新时读取）。
- 回合级改动基线（本阶段按真实工作区 `HEAD` 差异展示，文案明确标注「工作区」而非「本轮」）。
- 手机端（`src/mobile`）、`apps/relay`、`apps/relay-node`。

## Impacted Module Boundaries

- `apps/desktop/src/shared/`：新增 `git-review.ts`；在 `deliverables.ts` 增加 `SessionDeliverableItem`。
- `apps/desktop/src/main/`：新增 `services/git-review.ts`（`git:review-summary`、`git:review-file-diff`）；在 `services/git.ts` 仅导出已有内部解析函数；在 `services/deliverables.ts` 新增 `deliverables:list-session`；在 `index.ts` 注册 `registerGitReviewIpc()`。
- `apps/desktop/src/preload/index.ts`：在 `git` 与 `deliverables` 下暴露只读 IPC 封装及导出类型。
- `apps/desktop/src/renderer/src/`：
  - 新增：`redesign/git-events.ts`、`redesign/ComposerChangesBar.tsx`、`redesign/WorkspaceDiffPane.tsx`、`redesign/devin-composer.css`、`redesign/workspace-diff-pane.css`。
  - 修改：`features/preview/PreviewContext.tsx`、`redesign/ArtifactPreviewPane.tsx`、`redesign/Composer.tsx`、`redesign/ModelPanel.tsx`、`redesign/PermPicker.tsx`、`redesign/ContextRing.tsx`、`redesign/GitWidget.tsx`、`i18n/messages.ts`。
