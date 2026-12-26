# Tasks: devin-shell-sidebar-settings

## 1. OpenSpec 规范
- [x] 1.1 创建 `devin-shell-sidebar-settings` 变更文档（proposal / spec / design / tasks）
- [x] 1.2 运行 `openspec validate devin-shell-sidebar-settings --strict` 通过校验

## 2. 色盘、宽度偏好与窗口参数
- [x] 2.1 更新 `apps/desktop/src/renderer/src/styles/tokens.css` 为 `Devin.app v1.141.2` 原厂 Light/Dark token 与字体栈
- [x] 2.2 新增 `apps/desktop/src/renderer/src/theme/chatWidth.ts` 并在 `main.tsx` 首帧初始化
- [x] 2.3 更新 `apps/desktop/src/main/index.ts`（`OVERLAY_BG`、高度 `38px`、背景色、红绿灯坐标 `{ x: 13, y: 11 }`）与 `resizable.tsx`（`52` / `268` 默认尺寸与列表偏好字段）

## 3. L 型外壳与圆角岛
- [x] 3.1 新增 `DevinTopBar.tsx` 与 `devin-shell.css`
- [x] 3.2 更新 `Rail.tsx` 中 `IconRail`（头像移至底部、支持 `settingsOpen` 高亮）与 `ChatFirstShell.tsx` 组合 `.cf-island`

## 4. `268px` 分组会话栏、`Properties` 浮层、无外卡排版与岛内设置页
- [x] 4.1 在 `apps/desktop/src/renderer/src/i18n/messages.ts` 补齐中英文词条
- [x] 4.2 新增 `SessionListProps.tsx` 与 `devin-sidebar.css` 并接入 `Rail.tsx`
- [x] 4.3 新增 `devin-message.css` 并更新 `ConvMessage.tsx`（去外栏大头像、内联 `22px` 说话人头、回合刻度精修）
- [x] 4.4 新增 `DevinSettingsShell.tsx` 与 `devin-settings.css` 并重构 `SettingsPane.tsx` 为岛内全幅分组卡片式设置页

## 5. 验证收口
- [x] 5.1 运行 `openspec validate devin-shell-sidebar-settings --strict`、`corepack pnpm --filter @deva/desktop typecheck` 与 `corepack pnpm --filter @deva/desktop build`
- [x] 5.2 检查新增/修改文件行数与 `git status`
