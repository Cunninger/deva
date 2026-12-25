# Proposal

## Why

目前桌面端对话中的 `mermaid`、`svg` 与 `html` 代码块仅作纯文本语法高亮展示，交付卡（`present_files`）中的网页、SVG 与图表文件也只能调用系统外部默认应用打开（反观手机端已具备应用内网页沙箱预览）。在桌面端引入轻量化、零逃逸风险的实时预览（Live Artifacts Preview）能力，让流程图与矢量图直接在消息流内即写即看，同时让交互式网页与成品交付文件在右侧可调宽沙箱抽屉中一键预览并与侧边追问面板无冲突共存，显著缩短图表审阅与原型迭代反馈闭环。

## What Changes

- **In Scope（本次变更范围）**：
  - **隔离自定义预览协议与双层沙箱（`deva-preview://`）**：
    - 在主进程注册受控的自定义协议 `deva-preview://`，桌面主窗口 `renderer/index.html` 仅追加 `frame-src deva-preview:;`，**100% 保持宿主渲染层 `script-src 'self'` 安全基线不变**（解决 Chromium 中 `srcdoc`/`blob:`/`data:` 子框架继承父文档 `script-src 'self'` 导致内联脚本与外部 CDN 库全部失效的问题）。
    - 采用不可猜测的临时能力令牌（Ephemeral Token）登记两类预览源：① 内存中的行内 HTML 代码块片段（有界 LRU 容量上限 + 会话删除时经 `purgeSession` 自动清理）；② `present_files` 交付文件（仅接受 `(sessionId, toolUseId, index)` 由主进程经 `deliveredPath()` 解析，杜绝任意宿主机路径读取口子），并对 HTML 交付物开放入口文件所在目录 `dirname(entryPath)` 内的相对静态资源（`./style.css`、`./app.js`、图片等，经 `realpath` 符号链接安全边界校验防目录穿越）。
    - 协议响应头下发独立隔离的 CSP（允许 `https:` CDN 脚本/样式/字体/图片与内联脚本在预览内运行，显式阻断 `http://127.0.0.1`、`ws:` 等本地回环与局域网探测），渲染层统一通过 `<iframe sandbox="allow-scripts" referrerPolicy="no-referrer">`（无 `allow-same-origin`、无弹窗与顶层导航权限的独立不透明 `null` 源）承载。
  - **对话流原生内嵌预览 + 右侧抽屉展开（混合交互）**：
    - **`mermaid`、`svg` 与 `html` 围栏代码块默认消息内嵌预览**：在代码块头部统一提供 `预览 | 代码`（`Preview | Code`）切换开关、复制代码及「在右侧面板展开」按钮（`mermaid`/`svg` 提供缩放与底色控件；`html` 代码块在非空可渲染标签出现后以 450ms 流式静默防抖保帧避免逐 token 重载闪白，并通过严格校验 `ev.source` 与 `ev.origin === 'null'` 的 `ResizeObserver` 纯数值高度消息在 `160px..480px` 区间自适应高度，同时保持 `.md-code` 外层类名兼容划词代码引用与 `ConvMessage.tsx` 的 `NO_HOLD`）。
    - **系统提示词与 `browser` 工具边界校准**：在 `chat-prompts.ts`（`systemPrompt`、`sealedSystemPrompt`、`memberSystemPrompt`）新增 `【可视化与内嵌预览】` 规范，并在 `browser/index.ts`（`BROWSER_BRIEF` 与工具描述）明确要求模型：画流程图、架构图、数据可视化或展示界面原型时**直接在回复中输出 ` ```mermaid `、` ```svg ` 或 ` ```html ` 代码块**供对话内嵌渲染，切勿落盘写临时 `.html` 文件再调用 `browser`（`open`/`show`）弹出独立浏览器窗口。
    - **交付卡（`DeliverablesCard.tsx`）应用内预览**：对 `.html`、`.htm`、`.svg`、`.mmd`、`.mermaid`、`.md`、`.markdown` 交付文件提供应用内预览按钮（`Eye` 图标），点击在右侧预览抽屉打开（HTML 走多文件目录级沙箱，SVG/Mermaid/Markdown 走对应安全渲染器），同时完整保留原有的「用默认应用打开」「在文件夹中显示」「复制路径」操作。
  - **安全图形渲染与按需分包**：
    - `mermaid` 作为 `apps/desktop` 的 `devDependencies` 引入，**仅通过动态 `import('mermaid')` 按需懒加载**（首屏启动包体积零增长），启用 `securityLevel: 'strict'`、跟随桌面明暗主题同步配色。
    - `svg` 预览执行严格净化（剥离 `<script>`、`foreignObject` 危险嵌入、`on*` 事件属性与 `javascript:`/`data:text/html` 危险 URI）或安全隔离渲染，杜绝宿主 DOM XSS。
  - **右侧槽位与 `SideChatPane` 共存及原生窗口控件避让**：
    - 新增可拖拽调宽的右侧预览抽屉 `ArtifactPreviewPane.tsx`（支持刷新、预览/源码切换、缩放、在默认浏览器/应用中打开，宽度持久化入 `config.layout.previewWidth`），通过 `PreviewContext` 跨层唤起，零属性穿透超 800 行大文件。
    - 与 `SideChatPane` 共享 `.cf-convwrap` 的唯一右侧面板槽位（互斥展示，避免窄窗口下双右侧栏挤压主对话区）；当「实时预览」与「侧边提问」同时持有活跃内容时，右侧面板顶栏展示紧凑切换胶囊，无损保留双方状态。
    - 当任意右侧面板（预览或侧边提问）处于打开态并占据窗口最右缘时，在非 macOS 平台（Windows / Linux `titleBarOverlay`）将顶栏右侧 `140px` 原生窗口控制按钮避让内边距从 `.cf-conv__head` 转移至最右侧面板头部。
- **Out of Scope（非目标）**：
  - 不内置代码在线编辑回写或类 CodeSandbox 的 Node/打包器运行时（仅针对模型生成的标准 HTML/CSS/JS、CDN 原型、SVG 与 Mermaid 图表做轻量即时预览）。
  - 不新增任何 Agent 工具（仅校准系统提示词与既有 `browser` 工具的适用边界文案，引导模型优先用对话原生代码块内嵌预览图表与原型）。
  - 不改动 `apps/relay`、`apps/relay-node` 或手机端既有预览逻辑。

## Capabilities

### New Capabilities

- `live-artifacts-preview`: 桌面端 HTML / Mermaid / SVG / Markdown 交付物与代码块的轻量实时预览，涵盖 `deva-preview://` 隔离协议与临时令牌沙箱、多文件 HTML 交付物同目录资源加载、Mermaid 按需懒加载与流式防抖、SVG XSS 净化、行内图表切换，以及与侧边提问面板共享右侧槽位的可调宽预览抽屉。

### Modified Capabilities

<!-- 无既有主 specs 变更 -->

## Impact

- **受影响包**：仅 `apps/desktop`（`@deva/desktop`）；`apps/relay` 与 `apps/relay-node` 无需改动。
- **依赖项（`apps/desktop/package.json`）**：在 `devDependencies` 新增 `mermaid`（由 Vite 按动态 `import('mermaid')` 拆分为独立异步 chunk 打入 `out/renderer/assets/`，不进主进程 `dependencies`，首屏加载零额外体积）。
- **跨进程协议与安全基线**：
  - `apps/desktop/src/shared/preview.ts`（新增）：跨进程共用的预览源请求/响应类型与可预览扩展名判定。
  - `apps/desktop/src/preload/index.ts`：在 `window.deva` 暴露最小化的 `preview` 命名空间（注册行内 HTML 片段令牌、获取交付文件预览令牌/文本内容）。
  - `apps/desktop/src/renderer/index.html`：CSP 仅新增 `frame-src deva-preview:;`，保持 `script-src 'self'` 不变。
- **主进程模块**：
  - 新增 `apps/desktop/src/main/services/preview-protocol.ts`：封装 `deva-preview` 特权 scheme 声明、`protocol.handle` 请求路由、临时令牌注册表（LRU + `clearSessionPreviews`）、交付物同目录 `realpath` 边界守卫、独立响应 CSP 头与交付文本读取 IPC。
  - 轻量接线：`apps/desktop/src/main/index.ts`（应用就绪前声明 scheme，就绪后注册 handler 与 IPC；顺带收紧 `setWindowOpenHandler` 仅放行安全外部协议）、`apps/desktop/src/main/services/chat.ts`（`purgeSession` 内 1 行调用 `clearSessionPreviews(sessionId)`）、`apps/desktop/src/main/services/chat-prompts.ts` 与 `apps/desktop/src/main/services/browser/index.ts`（补齐内嵌可视化提示词规范并禁止用 `browser` 弹窗展示临时图表文件）。
- **渲染层模块（严格遵守 `AGENTS.md` 800 行上限）**：
  - 新增 `apps/desktop/src/renderer/src/features/preview/`（`PreviewContext.tsx`、`MermaidBlock.tsx`、`SvgPreview.tsx`、`HtmlSandboxFrame.tsx`、`svg-sanitize.ts`、`preview.css`）：承载预览上下文、按需加载 Mermaid 渲染器、SVG 净化缩放视图与沙箱 iframe 组件。
  - 新增 `apps/desktop/src/renderer/src/redesign/ArtifactPreviewPane.tsx`：承载右侧可调宽预览抽屉以及与 `SideChatPane` 共用右侧槽位的切换器外壳。
  - 轻量接线：`Markdown.tsx`（`CodeBlock` 按 `mermaid`/`svg`/`html` 挂载行内预览或抽屉入口）、`DeliverablesCard.tsx`（可预览扩展名展示应用内预览按钮）、`ConvMessage.tsx`（`NO_HOLD` 纳入行内预览节点）、`resizable.tsx`（`Layout.previewWidth` 与宽度夹取）、`ChatFirstShell.tsx` / `SideChatPane.tsx` / `side-chat.css` / `redesign.css`（包裹 `<PreviewProvider>`、右侧共享槽位切换及非 macOS 顶栏 `140px` 窗口按钮避让）、`i18n/messages.ts`（中英文对称词条）。
