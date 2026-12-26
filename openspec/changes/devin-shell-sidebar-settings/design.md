# Design: devin-shell-sidebar-settings

## Module Strategy（遵循 `AGENTS.md` < 800 行规则）

由于 `ChatFirstShell.tsx` (831L)、`Rail.tsx` (1417L)、`SettingsPane.tsx` (888L) 和 `redesign.css` (5891L) 均已超出 800 行，本变更将所有新增外壳、侧栏浮层、排版与设置页拆分为独立模块：

1. **主题与尺寸变量**：
   - `styles/tokens.css`：对齐 `Devin.app v1.141.2` 原厂 Light/Dark 色值，`--accent-fg` 统一为 `#ffffff`；追加 `--layout-ground` 与 `--island-border`。
   - `theme/chatWidth.ts`（新建）：读/写/应用 `chatWidth`（`default` / `wide`），在 `main.tsx` 首帧前调用。
   - `redesign/resizable.tsx`：调整默认常量 `ICONRAIL_W = 52`、`ICONRAIL_W_MAC = 52`、`SIDEBAR_DEFAULT = 268`，在 `Layout` 增补 `sessionGroup`、`sessionCompact`、`sessionChildren`。
   - `main/index.ts`：同步 `OVERLAY_BG`、叠加高度 `38px`、启动背景色与 macOS 红绿灯 `{ x: 13, y: 11 }`。

2. **L 型外壳与圆角岛**：
   - `redesign/DevinTopBar.tsx`（新建）：无业务状态的纯展示顶栏组件，承载侧栏折叠、角色名、主会话标签、副视图标签（含关闭）和 `+` 新建。
   - `redesign/devin-shell.css`（新建）：在 `redesign.css` 之后加载（由 `ChatFirstShell.tsx` import），通过精确选择器覆盖外壳网格、图标轨和 `.cf-island` 内各类子页面标题栏（避免大面积修改 5891 行的 `redesign.css`）。
   - `redesign/ChatFirstShell.tsx`：仅做组合装配，将 `ResizeHandle`、侧栏、主内容与岛内 `Settings` 包裹在 `.cf-island` 内。

3. **分组会话栏与 `Properties` 浮层**：
   - `redesign/SessionListProps.tsx`（新建）：
     - 提供 `useSessionViewPrefs()`（基于模块级监听器 + `saveLayout`），保证 `Properties` 浮层与 `Settings` 双向实时同步。
     - 提供 `SessionsHeader`（待处理收件箱筛选、搜索展开、滑杆 `Properties` 浮层、Devin `+ 新建对话` 轻盈行）、`buildSessionDisplaySections()`（按工作区 / 最近分组 + 分叉父子层级归并）与 `DevinThreadRow`（`44px`/`32px` 行高、`7px` 状态点、多人 `22px` 紧凑头像组、第二行橙色待确认文案）。
   - `redesign/devin-sidebar.css`（新建）：定义新会话栏、浮层与低噪音行样式。
   - `redesign/Rail.tsx`：`IconRail` 调整用户头像到底部并支持 `settingsOpen` 高亮；`tab === 'chats'` 且非归档视图时切换使用 `SessionsHeader` + `DevinThreadRow` + 分组结构，保留右键菜单、多选批量栏、`archiveView` 和 `roster` 逻辑不变。

4. **无外卡对话排版与岛内设置页**：
   - `redesign/devin-message.css`（新建）：移除用户/助手左右 `32px` 外栏，用户消息改为右对齐 `16px` 浅灰胶囊，优化正文排版与 `.cf-toc` 回合刻度。
   - `redesign/ConvMessage.tsx`：去掉用户右侧头像，把助手/成员 `22px` 头像与名称合并为 `speakerLead` 传入 `ProcessFold` 或消息头。
   - `redesign/DevinSettingsShell.tsx` + `devin-settings.css`（新建）：岛内 `position: absolute; inset: 0; z-index: 35` 全幅设置布局（`220px` 可搜索导航 + 居中分组卡片 `Appearance` / `Preferences`），`Esc` 键关闭；`SettingsPane.tsx` 接入新外壳与 `search` 独立分区。

## Safety & Invariants

- 不修改任何会话历史写入、权限审批或 IPC 安全边界。
- 复用既有 `window.deva.config.set`（主进程内部走 `writeFileAtomic()`）。
- `Settings` 打开期间不卸载 `LiveConversation` 与 `RightSideDock`，关闭后草稿、滚动位置、右侧预览和 Diff 展开态原样保留。
