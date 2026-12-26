# Proposal: Devin 式 L 型外壳、`268px` 分组会话栏、无外卡对话排版与岛内设置页

## Why

第 1+2 步（`devin-composer-diff-review`）已落地双层变更输入框与右栏只读审阅面板。接下来完成第 3 步整体视觉与外壳升级：对齐本机 `Devin.app v1.141.2` 原厂色盘（`#E8E7E8` / `#0F0F0F` L 型底托 + 圆角 `#FCFCFC` / `#141414` 悬浮工作岛）和 `Devin-UI.zip` 实测比例（`52 : 268 : 668/724`），并把会话列表降噪为按工作区分组的 `Sessions` 栏 + `Properties` 浮层、优化无外卡消息排版与右边缘回合刻度，同时把设置页从紧凑弹框升级为岛内全幅分组卡片式 `Preferences`。

## In Scope

- **Devin 原厂色盘与窗口参数**：
  - 更新 `tokens.css`（Light/Dark 全套语义 token、`Inter` 与 `JetBrains Mono` 字体栈）。
  - 新增 `theme/chatWidth.ts` 支持 `default (668px)` / `wide (860px)` 对话阅读宽度切换并持久化。
  - 更新 `apps/desktop/src/main/index.ts` 启动底色、`OVERLAY_BG`、叠加区高度（`38px`）与 macOS 红绿灯坐标（`{ x: 13, y: 11 }`）。
- **L 型底托与圆角岛式外壳**：
  - 新增 `DevinTopBar.tsx`（`38px` 顶栏：侧栏收起键、当前角色、会话标签页、副视图标签与关闭、快捷新建）与 `devin-shell.css`。
  - `IconRail` 调整为 `52px` 无边框极简图标轨，用户头像收至底部；右侧内容（含 `Rail`、主对话、右栏、`TasksPane`、`BotsPane`、岛内 `Settings`）统一装进 `10px` 圆角悬浮岛 `.cf-island`。
- **`268px` 工作区分组会话栏与 `Properties` 浮层**：
  - 新增 `SessionListProps.tsx` 与 `devin-sidebar.css`：`Sessions` 顶栏（待处理收件箱筛选、搜索开关、`Properties` 滑杆浮层）、Devin 式 `+ 新建对话` 轻盈行、按工作区分组 / 按最近更新、紧凑视图、层级展示分叉子会话，以及低噪音 `DevinThreadRow`（单人用 `7px` 状态点、多人保留 `22px` 紧凑群组头像、第二行待处理态显示橙色可行动原因）。
  - 保留右键菜单、多选批量操作、已归档视图与角色花名册全部既有功能。
- **无外卡对话排版与岛内设置页**：
  - 新增 `devin-message.css`，更新 `ConvMessage.tsx`：移除用户消息右侧大头像、改为右对齐浅灰胶囊；助手/成员使用 `22px` 内联头部头像并释放正文整栏宽度；细化右侧 `.cf-toc` 回合刻度样式。
  - 新增 `DevinSettingsShell.tsx` 与 `devin-settings.css`：将 `Settings` 升级为岛内全幅左侧 `220px` 导航 + 右侧居中分组卡片布局，增加 `Chat width` 与「会话列表默认分组」设置项，同时精简 `SettingsPane.tsx`。

## Out of Scope

- 不改动后端 Agent 循环、权限闸门、工具目录、会话持久化协议或手机端/relay。
- 不改动已完成的 `ComposerChangesBar` 与 `WorkspaceDiffPane` 核心功能逻辑（仅自动继承新 token 与宽屏变量）。
- 不新增独立进程或远程依赖字体。

## Impacted Module Boundaries

- `apps/desktop/src/main/index.ts`：窗口背景色、标题栏叠加区与红绿灯位置微调。
- `apps/desktop/src/renderer/src/styles/tokens.css` & `theme/chatWidth.ts` & `main.tsx`。
- `apps/desktop/src/renderer/src/redesign/`：
  - 新增：`DevinTopBar.tsx`、`devin-shell.css`、`SessionListProps.tsx`、`devin-sidebar.css`、`devin-message.css`、`DevinSettingsShell.tsx`、`devin-settings.css`。
  - 修改：`resizable.tsx`、`ChatFirstShell.tsx`、`Rail.tsx`、`ConvMessage.tsx`、`SettingsPane.tsx`、`i18n/messages.ts`。
