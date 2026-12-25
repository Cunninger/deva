# Tasks

## 1. 依赖配置、跨进程预览协议与宿主 CSP 接线

- [x] 1.1 在 `apps/desktop` 的 `devDependencies` 中新增 `mermaid`（执行 `corepack pnpm --filter @deva/desktop add -D mermaid`），确保不进入主进程 `dependencies`；检查 `apps/desktop/package.json` 与 `pnpm-lock.yaml` 依赖归属无误。
- [x] 1.2 新建 `apps/desktop/src/shared/preview.ts` 定义 `PreviewKind`、`PreviewInlineRequest`、`PreviewDeliverableRef`、`PreviewOpenResult`、`PreviewReadResult` 与可预览扩展名判定函数 `previewKindOfName`；在 `apps/desktop/src/preload/index.ts` 的 `window.deva` 暴露 `preview` 桥接命名空间，并在 `apps/desktop/src/renderer/index.html` 的 CSP 中仅追加 `frame-src deva-preview:;`（保持 `script-src 'self'` 不变）；运行 `corepack pnpm --filter @deva/desktop typecheck:node` 验证类型通过。

## 2. 主进程 `deva-preview://` 隔离协议与安全沙箱服务

- [x] 2.1 新建 `apps/desktop/src/main/services/preview-protocol.ts`，实现 `registerPreviewScheme()`、有界 LRU 临时令牌注册表、`clearSessionPreviews(sessionId)`、行内 HTML 片段注册、基于 `(sessionId, toolUseId, index)` → `deliveredPath()` 的交付文件能力校验、同目录相对资源的 `isWithinDir`（`realpath` 跟随符号链接）越界拦截以及独立隔离响应 CSP 头（放行 `https:` CDN 与内联脚本，阻断 `http://127.0.0.1` 与 `ws:`）；在 `apps/desktop/src/main/index.ts` 完成特权 scheme 与协议/IPC 挂载（同时收紧 `setWindowOpenHandler` 仅允许 `http:`/`https:` 外部打开），并在 `apps/desktop/src/main/services/chat.ts` 的 `purgeSession` 中接入 `clearSessionPreviews(sessionId)`；运行 `corepack pnpm --filter @deva/desktop typecheck:node` 验证主进程零错误。
- [x] 2.2 编写并运行 Node 自动化测试脚本校验 `preview-protocol.ts` 核心安全边界：验证有效令牌返回预期 MIME 与隔离 CSP 头（不含 `http:`/`ws:` 放行）、LRU 淘汰与 `clearSessionPreviews` 会话吊销生效、未登记/跨会话交付索引拒绝读取，以及 `../` 路径穿越与指向外部文件的符号链接均返回 `403`。

## 3. 渲染层 SVG 净化、按需加载 Mermaid 与沙箱视图组件

- [x] 3.1 新建 `apps/desktop/src/renderer/src/features/preview/svg-sanitize.ts` 实现无外部依赖的 `sanitizeSvg`（校验 `<svg>` 根节点，递归剥离 `script`/`foreignObject`/`iframe`/`object`/`embed` 等高危节点、全部 `on*` 事件属性以及 `javascript:`/`vbscript:`/`data:text/html` 危险 URI），并运行 Node 自动化单测覆盖常见 SVG XSS 载荷（`<script>`、大小写混淆 `onLoad`/`onError`、实体编码 `javascript:`、`foreignObject` 嵌入 HTML）确保 100% 剥离且合法图形完整保留。
- [x] 3.2 新建 `apps/desktop/src/renderer/src/features/preview/` 下的 `PreviewContext.tsx`（管理当前抽屉目标与右侧面板激活标签）、`HtmlSandboxFrame.tsx`（渲染固定白底 `<iframe sandbox="allow-scripts" referrerPolicy="no-referrer">` 并支持刷新）、`SvgPreview.tsx`（净化 SVG 渲染、50%–300% 缩放与透明棋盘格/浅色底/跟随主题切换）、`MermaidBlock.tsx`（动态 `import('mermaid')` 懒加载、`securityLevel: 'strict'`、明暗主题同步、280ms 流式防抖保帧及语法错误降级源码）与 `preview.css`；运行 `corepack pnpm --filter @deva/desktop typecheck:web` 验证全部预览组件编译通过。

## 4. 消息流代码块、交付卡与右侧共享槽位集成

- [x] 4.1 在 `apps/desktop/src/renderer/src/i18n/messages.ts` 对称新增预览相关中英文词条（预览/代码切换、在右侧展开、刷新、缩放、背景底色切换、语法错误提示、右侧「预览 / 侧边提问」双标签切换等），并通过脚本断言 `zh-CN` 与 `en` 词条键集合完全对称。
- [x] 4.2 更新 `apps/desktop/src/renderer/src/features/chat/Markdown.tsx`（保持 `.md-code` 外层结构不变：非 `muted` 状态下 `mermaid`、`svg` 与含可渲染标签的 `html`/`htm` 代码块统一默认在消息流内提供行内 `预览 | 代码` 切换、复制与右侧展开按钮，其中行内 HTML 支持 450ms 流式防抖保帧及严格校验 `ev.source` / `ev.origin === 'null'` 的 `160px..480px` 高度自适应）、`apps/desktop/src/redesign/ConvMessage.tsx`（`NO_HOLD` 纳入行内预览选择器防止流式高度锁死）、`apps/desktop/src/renderer/src/features/chat/DeliverablesCard.tsx`（对 `.html`/`.htm`/`.svg`/`.mmd`/`.mermaid`/`.md`/`.markdown` 存活交付文件展示 `Eye` 应用内预览按钮），以及 `apps/desktop/src/main/services/chat-prompts.ts` 与 `apps/desktop/src/main/services/browser/index.ts`（新增【可视化与内嵌预览】提示词规范并禁止模型为画流程图/预览写临时 HTML 调用 `browser` 弹窗）；运行 `corepack pnpm --filter @deva/desktop typecheck` 验证通过。
- [x] 4.3 在 `apps/desktop/src/renderer/src/redesign/resizable.tsx` 扩展 `Layout.previewWidth` 与 `clampPreview()`，新建 `apps/desktop/src/renderer/src/redesign/ArtifactPreviewPane.tsx` 实现右侧可调宽预览抽屉与 `RightSideDock`（与 `SideChatPane` 共享 `.cf-convwrap` 唯一右侧槽位，二者均活跃时顶栏展示双标签切换胶囊并保留双方状态），在 `ChatFirstShell.tsx`、`SideChatPane.tsx`、`side-chat.css` 与 `redesign.css` 完成轻量挂载及非 macOS 平台顶栏右侧 `140px` 原生窗口控制按钮避让转移；运行 `corepack pnpm --filter @deva/desktop typecheck` 并检查所有受影响源文件符合 `AGENTS.md` 行数与函数规模规范。

## 5. 集成验证与构建检查

- [x] 5.1 运行完整自动化验证套件（协议沙箱与符号链接越界测试、SVG XSS 净化单测、中英文 i18n 对称校验）、`corepack pnpm --filter @deva/desktop typecheck`、`corepack pnpm --filter @deva/desktop build`（验证 `mermaid` 被拆分为独立异步 chunk 而未混入首屏入口）与 `openspec validate "live-artifacts-preview" --strict`，确保全部零错误、零警告通过。
- [x] 5.2 在桌面端 GUI 实机验收关键交互场景：向模型请求绘制流程图或交互原型时模型直接在回复中输出内嵌代码块而不弹出独立浏览器窗口；`mermaid`、`svg` 与 `html` 代码块均默认在消息气泡内实时渲染并支持源码切换、自适应高度/缩放与右侧展开，流式输出期间平滑无闪烁；多文件网页/SVG/Markdown 交付卡点击预览在右侧抽屉沙箱正常渲染且外部 CDN 可用；右侧预览抽屉与侧边提问面板同时打开时顶栏双标签无损切换且拖拽调宽持久化正常。
