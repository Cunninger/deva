# Design

## Context

动机与范围边界见 [proposal.md](./proposal.md)，外部行为契约见 [specs/live-artifacts-preview/spec.md](./specs/live-artifacts-preview/spec.md)。

结合桌面端现有架构与安全基线，影响本次技术方案的四个核心约束如下：
1. **Chromium 子框架 CSP 继承机制**：桌面渲染层 `apps/desktop/src/renderer/index.html` 配置了严格 CSP：`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss: https:`。手机端（`src/mobile/index.html`）未设 CSP，因此 `<iframe sandbox="allow-scripts" srcDoc>` 可直接运行内联脚本；但在桌面端，`about:srcdoc`、`blob:` 与 `data:` 均属本地 scheme，Chromium 会强制令其继承父文档的 `PolicyContainer`（即 `script-src 'self'`），导致 HTML 原型中的内联 `<script>`、`onclick` 及 CDN 库（Tailwind / Chart.js / ECharts / D3 / Three.js）全部被拦截，而放宽主文档 `script-src` 则会破坏宿主渲染层的 XSS 防线。
2. **多文件网页交付约定（`tools.ts:150`）**：`present_files` 工具明确指示模型「网站等多文件产物只交付入口文件（如 `index.html`）」。纯 `srcDoc` 方案无法解析同目录下的 `./style.css`、`./app.js` 与图片资源。
3. **文件与函数规模红线（`AGENTS.md`）**：`ChatFirstShell.tsx`（824 行）、`Conversation.tsx`（1150+ 行）、`blocks.tsx`（2320+ 行）、`preload/index.ts`（1323 行）均已超过 800 行上限。预览能力必须放入独立模块，通过 React Context 跨层触发，严禁向超限大文件塞入业务逻辑或层层透传回调。
4. **不触碰会话历史与工具目录表**：本次变更不改写任何会话消息历史（无需 `historyLocked()` 门禁），不新增任何 Agent 工具（`tool-catalog.ts` 与 `agent-loop.ts` 的 `loopTools` 零改动，仅在 `chat-prompts.ts` 与 `browser/index.ts` 的工具文案中明确对话原生内嵌可视化规范，防止模型用独立浏览器弹窗展示临时图表）；预览面板宽度持久化复用 `config:set` 底层的 `writeFileAtomic()`（`main/services/atomic-write.ts`）。

## Goals / Non-Goals

**Goals:**
- 通过主进程 `deva-preview://` 自定义特权协议 + 临时能力令牌（Ephemeral Capability Token）+ 渲染层 `<iframe sandbox="allow-scripts" referrerPolicy="no-referrer">`，在不触动宿主 `script-src 'self'` 的前提下实现独立响应 CSP 与多文件 HTML 交付物同目录相对资源加载。
- 通过 `devDependencies` + 动态 `import('mermaid')` 将 Mermaid 拆分为纯异步按需 chunk，保持桌面窗口冷启动零额外 JS 负担。
- 实现「`mermaid` / `svg` / `html` 围栏代码块默认全部在消息流内直接内嵌预览（均支持右侧抽屉展开），成品交付卡走右侧抽屉」的混合布局，与 `SideChatPane` 共用 `.cf-convwrap` 唯一右侧槽位并解决非 macOS `titleBarOverlay` 顶栏遮挡问题。

**Non-Goals:**
- 不在主进程启动额外的本地 HTTP 监听端口（自定义协议 `protocol.handle('deva-preview', ...)` 仅在当前 Electron 会话进程内生效，零端口冲突且外部进程不可访问）。
- 不允许沙箱预览页面访问 `window.deva`、宿主 `localStorage`/`indexedDB` 或探测本机 `http://127.0.0.1` / `ws:` 服务。

## Decisions

### 1. `deva-preview://` 隔离协议、临时令牌注册表与响应级 CSP
- **选择**：
  - 在 `apps/desktop/src/main/services/preview-protocol.ts` 导出 `registerPreviewScheme()`（于 `app.whenReady()` 之前调用 `protocol.registerSchemesAsPrivileged([{ scheme: 'deva-preview', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])`）与 `registerPreviewProtocolAndIpc()`（于 `app.whenReady()` 内注册 `protocol.handle('deva-preview', ...)` 与 `preview:*` IPC）。
  - `renderer/index.html` 的 CSP 仅追加 `frame-src deva-preview:;`，宿主 `script-src 'self'` 原封不动。
  - **两类临时能力令牌（128-bit `randomBytes(16).toString('hex')` 作 host `deva-preview://<token>/...`）**：
    1. **行内 HTML 片段令牌（`kind: 'inline'`）**：渲染层传入 `{ sessionId, html, title? }`（限制单份 HTML 上限 `2 MB`），主进程存入有界 LRU Map（上限 `64` 条，超出淘汰最久未用项）并按 `sessionId` 建反向索引；会话被删除时 `chat.ts` `purgeSession(sessionId)` 调用 `clearSessionPreviews(sessionId)` 立即吊销。请求 `deva-preview://<token>/index.html` 返回注入了只读 `ResizeObserver` 高度探针脚本的 UTF-8 HTML，单向通过 `parent.postMessage({ __devaPreviewHeight: h }, '*')` 上报内容高度；宿主 `HtmlSandboxFrame.tsx` 在消息内嵌模式（`compact`）下按 `450ms` 流式静默防抖保帧，并严格校验 `ev.source === iframeRef.current?.contentWindow`、`ev.origin === 'null'` 及有限纯数值后将内嵌高度夹取至 `160px..480px`（默认 `340px`）。
    2. **交付文件令牌（`kind: 'deliverable'`）**：渲染层**只允许传 `{ sessionId, toolUseId, index }`**（绝不接受渲染层传任意文件路径），主进程调用 `deliveredPath(sessionId, toolUseId, index)` 解析真实入口文件 `entryPath`。
       - 若为 `.html`/`.htm`：令牌绑定 `{ sessionId, baseDir: dirname(entryPath), entryName: basename(entryPath) }`，返回入口 URL `deva-preview://<token>/<encodeURIComponent(entryName)>`。当页面内请求相对资源 `deva-preview://<token>/assets/app.js` 时，主进程解码 pathname 并拼接到 `baseDir` 下，**使用 `fs-guard.ts` 的 `isWithinDir(resolvedTarget, baseDir)`（底层 `realpathSync.native` 跟随符号链接）校验真实落点仍在 `baseDir` 之内**且为普通文件，越界或指向目录外的符号链接一律返回 `403 Forbidden`。
       - 若为 `.svg` / `.mmd` / `.mermaid` / `.md` / `.markdown`：通过 `preview:read-deliverable` IPC 同样经 `deliveredPath(sessionId, toolUseId, index)` 读取受限长度（上限 `1 MB`）的 UTF-8 文本与扩展名类型交由渲染层专用安全预览组件展示（同时提供源码切换视图）。
  - **独立响应 CSP 与双层沙箱**：
    - `protocol.handle` 返回的每个 HTML 响应均携带独立响应头：
      - `Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: deva-preview: blob:; style-src 'unsafe-inline' https: deva-preview:; img-src * data: blob: deva-preview:; font-src https: data: deva-preview:; media-src https: data: blob: deva-preview:; worker-src blob:; connect-src https: deva-preview:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`
      - `Access-Control-Allow-Origin: *`（因 `<iframe sandbox="allow-scripts">` 不带 `allow-same-origin`，iframe 的 Origin 为 `null`，开放该令牌子资源的 CORS 响应头可保证 `<script type="module" src="./app.js">` 与 `fetch('./data.json')` 在不透明源下正常加载，同时随机 128-bit 令牌防止跨预览猜测）
      - `X-Content-Type-Options: nosniff`
    - 渲染层 `HtmlSandboxFrame.tsx` 固定使用 `<iframe sandbox="allow-scripts" referrerPolicy="no-referrer" src={url} />`（严禁加 `allow-same-origin`、`allow-popups` 或 `allow-top-navigation`），且顺带在 `main/index.ts` 的 `setWindowOpenHandler` 增加 `^https?:` 协议白名单作纵深防御。
- **备选方案**：
  - *方案 A（`srcDoc` + 放宽主窗口 `script-src 'unsafe-inline' https:`）*：直接瓦解主窗口渲染层的 CSP 脚本防护，且不支持多文件 HTML 交付物相对路径，否决。
  - *方案 B（主进程起 `127.0.0.1:<port>` 本地 HTTP 服务）*：本机其他进程可通过端口扫描访问，且同端口会导致不同预览共享同源（若不配 `sandbox`），生命周期与防火墙弹窗不如进程内 `protocol.handle` 干净，否决。

### 2. Mermaid 按需异步分包、主题同步与流式防抖（`MermaidBlock.tsx`）
- **选择**：
  - 将 `mermaid` 加入 `apps/desktop/package.json` 的 `devDependencies`（对齐 `react-markdown`、`rehype-highlight`、`lucide-react` 惯例），在 `MermaidBlock.tsx` 内部通过模块级单例 `let mermaidPromise: Promise<typeof import('mermaid').default> | null = null` 执行 `import('mermaid')`，保证未遇到 `mermaid` 块时主渲染包零体积增加，且离线/内网环境开箱即用。
  - 每次渲染前按当前 `document.documentElement.getAttribute('data-theme') === 'dark'` 同步配置 `mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', suppressErrorRendering: true })`，并通过 `MutationObserver` 监听根节点 `data-theme` 变化自动重绘。
  - **流式防抖与保帧**：监听 `code` 文本变化时设置 `280ms` 防抖定时器（首帧若代码块已完整存在同样走轻量异步渲染）；重绘期间保留上一帧成功的 `svgHtml`（避免流式生长时白屏闪烁），若 `mermaid.parse` / `mermaid.render` 抛出语法错误：
    - 若此前已有成功渲染帧且文本仍在变化，继续展示上一帧有效图形并附轻量角标；
    - 若从未成功渲染或稳定后仍报错，展示紧凑的语法错误提示条并直接回显高亮源码视图（同时清理 Mermaid 可能残留在 DOM 中的临时错误节点），绝不抛出未捕获异常。
  - 渲染产出的 SVG 字符串在挂载前再过一遍 `sanitizeSvg()` 二次净化（剥离任何潜在 `<script>` 与 `on*` 属性），杜绝第三方库绕过风险。

### 3. SVG 严格净化与多底色缩放视图（`svg-sanitize.ts` + `SvgPreview.tsx`）
- **选择**：
  - 实现纯函数 + `DOMParser` 双重净化器 `sanitizeSvg(raw: string)`（抽成纯逻辑模块以便 Node 环境与浏览器 DOM 环境均可单测验证）：
    1. 校验存在合法 `<svg>` 根节点；
    2. 递归移除高危标签：`script`、`foreignobject`、`iframe`、`frame`、`frameset`、`object`、`embed`、`applet`、`meta`、`base`、`audio`、`video`、`portal`；
    3. 遍历全部存活元素的属性：一律删除所有 `on*` 事件属性（忽略大小写与空白），对 `href`、`xlink:href`、`src`、`action`、`formaction` 及 `style` 属性中含有 `javascript:`、`vbscript:` 或 `data:text/html`（含控制字符/实体混淆归一化后）的属性值予以剥离；
  - `SvgPreview.tsx` 提供 50%–300% 缩放控件（`-`、`100%`、`+`）、背景底色切换（跟随界面 / 浅色白底 / 透明棋盘格，解决黑字透明底 SVG 在深色主题下看不清的问题）以及「在右侧面板展开」操作。

### 4. 模块划分、混合交互与右侧共享槽位（遵守 `AGENTS.md` <800 行规范）
- **新增模块清单（每个文件均远低于 800 行，单函数低于 150 行）**：
  - `apps/desktop/src/shared/preview.ts`（~60 行）：`PreviewKind`（`'html' | 'svg' | 'mermaid' | 'markdown'`）、`DeliverablePreviewPayload`、可预览扩展名判定 `previewKindOfName(name)`。
  - `apps/desktop/src/main/services/preview-protocol.ts`（~260 行）：`deva-preview://` 协议路由、令牌注册表、路径边界校验、响应 CSP 常量与 `preview:register-inline` / `preview:open-deliverable` / `preview:read-deliverable` IPC。
  - `apps/desktop/src/renderer/src/features/preview/svg-sanitize.ts`（~130 行）：无外部依赖的严格 SVG XSS 净化器。
  - `apps/desktop/src/renderer/src/features/preview/PreviewContext.tsx`（~120 行）：管理右侧预览抽屉状态（当前打开的预览项 `PreviewTarget`、`rightTab: 'preview' | 'sidechat'` 激活态、`openPreview`、`closePreview`），使 `Markdown.tsx` 与 `DeliverablesCard.tsx` 直接 `usePreview()` 即可唤起抽屉，**零改动 `Conversation.tsx` 与 `blocks.tsx`**。
  - `apps/desktop/src/renderer/src/features/preview/MermaidBlock.tsx`（~180 行）、`SvgPreview.tsx`（~140 行）、`HtmlSandboxFrame.tsx`（~130 行）与 `preview.css`（~240 行）。
  - `apps/desktop/src/renderer/src/redesign/ArtifactPreviewPane.tsx`（~280 行）：包含右侧共享槽位容器 `RightSideDock` 与预览抽屉本体 `ArtifactPreviewPane`（支持刷新 iframe、预览/源码切换、缩放、对交付文件调用 `window.deva.deliverables.open` 在系统默认浏览器/应用中打开，以及当 `SideChatPane` 也有活跃线程/打开态时的顶栏双标签切换胶囊）。
- **既有文件最小化触点**：
  - `Markdown.tsx`（当前 130 行 → ~225 行）：`CodeBlock` 识别 `mermaid`、`svg`（或以 `<svg` 开头的 `xml`）、含有效标签的 `html`/`htm`（`isRenderableHtmlSnippet`），保持外层 `<div className="md-code">` 不变（确保 `ConvMessage.tsx:80` 的 `quoteOf` 正常识别），三者统一默认在消息流内渲染 `预览 | 代码` 切换 + `在右侧面板展开` + `复制`；思考块（`muted === true`）内不自动展开预览以免干扰弱化思考流。
  - `chat-prompts.ts` 与 `browser/index.ts`：在 `systemPrompt`、`sealedSystemPrompt`、`memberSystemPrompt` 新增 `【可视化与内嵌预览】` 规范，并在 `BROWSER_BRIEF` 与 `browserToolSpec.description` 明确禁止为展示流程图/原型去写临时 HTML 文件并用 `browser`（`open`/`show`）弹出独立窗口。
  - `ConvMessage.tsx`（当前 ~600 行，1 行调整）：`NO_HOLD` 选择器追加 `, .md-code--preview`，防止流式期间行内图表切换/伸缩锁死气泡最小高度。
  - `DeliverablesCard.tsx`（当前 265 行 → ~310 行）：当 `previewKindOfName(f.name)` 非空且文件存在时，在 `.deliv__actions` 首部渲染 `Eye` 预览按钮，点击调用 `openPreview({ source: 'deliverable', sessionId, toolUseId: block.id, index: i, name: f.name, kind })`。
  - `resizable.tsx`（当前 166 行 → ~190 行）：`Layout` 新增 `previewWidth?: number` 及 `PREVIEW_DEFAULT = 480`、`PREVIEW_MIN = 320`、`PREVIEW_MAX = 760` 与 `clampPreview()`（持久化走既有 `saveLayout` → `config.set` → `writeFileAtomic`）。
  - `ChatFirstShell.tsx`（当前 824 行）：仅用 `<PreviewProvider>` 包裹并用 `<RightSideDock sideChat={sideChat} ... />` 替换原 `<SideChatPane ... />` 调用（净增不超过 5 行）。
  - **Windows / Linux `titleBarOverlay` 顶栏避让（`redesign.css` & `side-chat.css`）**：
    - 在 `.cf-convwrap` 下，利用 `:not(.is-mac) .cf-convwrap:has(> .cf-rightpane) .cf-conv__head { padding-right: var(--space-4); }` 释放主对话头右侧的 `140px` 留白，同时对最右侧面板头 `:not(.is-mac) .cf-rightpane__head, :not(.is-mac) .cf-sidechat__head { padding-right: 144px; }` 预留原生最小化/最大化/关闭按钮空间。

## Risks / Trade-offs

- **[Risk] `mermaid` 完整依赖包包含大量冷门图表子包导致构建时间或产物体积略增** → Mitigation：仅放 `devDependencies` 并严格走动态 `import('mermaid')`，Vite 将各图种拆成独立懒加载小 chunk，主入口 bundle 零膨胀，用户在未打开流程图对话时完全不加载。
- **[Risk] LLM 生成的 HTML 页面未显式声明背景色，在桌面深色主题下文字变黑看不清** → Mitigation：复用手机端 `commit 447c113` 已验证的最佳实践，预览 `<iframe>` 容器固定设 `background: #ffffff; color-scheme: light`；SVG 预览则额外提供「透明棋盘格 / 浅色底 / 跟随主题」一键切换按钮。
- **[Risk] 沙箱 HTML 内的 `<a href="https://...">` 点击在 iframe 内直接跳转导致脱离原预览，或尝试恶意协议跳转** → Mitigation：`deva-preview://` 的 CSP 限制 `form-action 'none'; frame-src 'none'`，`sandbox="allow-scripts"` 禁止 `top-navigation` 与 `popups`；面板工具栏提供「刷新 / 重置预览」按钮可随时一键回到初始画面，且主进程 `setWindowOpenHandler` 收紧为仅允许 `http:` / `https:` 调起 `shell.openExternal`。
