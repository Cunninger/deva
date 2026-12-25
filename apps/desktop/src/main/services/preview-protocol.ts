import { ipcMain, protocol } from 'electron'
import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, dirname, extname, resolve, sep } from 'node:path'
import {
  previewKindOfName,
  type PreviewDeliverableRef,
  type PreviewInlineRequest,
  type PreviewOpenResult,
  type PreviewReadResult
} from '../../shared/preview'
import { deliveredPath } from './deliverables'
import { isWithinDir } from './fs-guard'

/**
 * 桌面端轻量 Artifacts 隔离预览协议（deva-preview://）：
 *
 * 为什么不用 srcdoc / blob: / data:：
 *   Chromium 中本地 scheme 子框架强制继承父文档（renderer/index.html）的 CSP（script-src 'self'），
 *   导致 HTML 原型中的内联 <script>、事件处理器与外部 HTTPS CDN 库全部被拦截；
 *   若放宽父文档 script-src 则直接破坏宿主渲染层 XSS 基线。
 *
 * 安全设计：
 *   1. 宿主 index.html 仅开放 frame-src deva-preview:，script-src 'self' 保持零放宽；
 *   2. deva-preview://<128位随机令牌>/... 作为网络级自定义协议，由本模块下发独立响应 CSP：
 *      允许内联脚本与 https: 前端 CDN，但显式阻断 http://127.0.0.1、http://localhost 与 ws:/wss: 本地探测；
 *   3. 渲染层 iframe 固定 sandbox="allow-scripts"（严禁 allow-same-origin / allow-popups / allow-top-navigation），
 *      运行在独立不透明 null 源中，无法触达 window.parent.deva 或宿主存储；
 *   4. 交付文件仅接受 (sessionId, toolUseId, index) 经 deliveredPath() 解析，绝不接受渲染层传入任意路径；
 *      多文件 HTML 交付物的同目录相对资源经字面边界 + realpath 符号链接双重校验，严防 ../ 与软链穿越。
 */

export const PREVIEW_SCHEME = 'deva-preview'

/** 预览页面独立响应 CSP：放行内联与 HTTPS CDN，阻断明文 HTTP / 本地回环 / WebSocket / 插件与表单外发。 */
export const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https: deva-preview: blob:",
  "style-src 'unsafe-inline' https: deva-preview:",
  "img-src * data: blob: deva-preview:",
  "font-src https: data: deva-preview:",
  "media-src https: data: blob: deva-preview:",
  'worker-src blob:',
  'connect-src https: deva-preview:',
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

const MAX_PREVIEW_TOKENS = 64
const MAX_INLINE_HTML_BYTES = 2 * 1024 * 1024
const MAX_ASSET_BYTES = 25 * 1024 * 1024
const MAX_READ_TEXT_BYTES = 1024 * 1024
const MAX_HTML_SOURCE_SNIPPET = 200_000

const TOKEN_RE = /^[0-9a-f]{32}$/

type InlineEntry = {
  kind: 'inline'
  sessionId: string
  html: string
  createdAt: number
}

type DeliverableEntry = {
  kind: 'deliverable'
  sessionId: string
  baseDir: string
  entryName: string
  entryPath: string
  createdAt: number
}

type PreviewEntry = InlineEntry | DeliverableEntry

/** 有界 LRU 表：Map 保持插入顺序，命中或写入时移至末尾，超限时淘汰首项。 */
const tokenStore = new Map<string, PreviewEntry>()
let maxTokensLimit = MAX_PREVIEW_TOKENS

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm'
}

/** 必须在 app.whenReady() 之前调用：声明 deva-preview 为支持标准 URL 解析、Fetch 与 CORS 的安全 scheme。 */
export function registerPreviewScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PREVIEW_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true
      }
    }
  ])
}

function putToken(entry: PreviewEntry): string {
  const token = randomBytes(16).toString('hex')
  while (tokenStore.size >= maxTokensLimit) {
    const oldest = tokenStore.keys().next().value
    if (oldest === undefined) break
    tokenStore.delete(oldest)
  }
  tokenStore.set(token, entry)
  return token
}

function touchToken(token: string): PreviewEntry | undefined {
  const entry = tokenStore.get(token)
  if (!entry) return undefined
  tokenStore.delete(token)
  tokenStore.set(token, entry)
  return entry
}

/** 会话被删除时立即吊销该会话名下的全部临时预览令牌（由 chat.ts purgeSession 调用）。 */
export function clearSessionPreviews(sessionId: string): number {
  if (!sessionId) return 0
  let removed = 0
  for (const [token, entry] of tokenStore) {
    if (entry.sessionId === sessionId) {
      tokenStore.delete(token)
      removed++
    }
  }
  return removed
}

/** 仅供自动化单元测试重置或调整 LRU 容量上限。 */
export function resetPreviewStoreForTest(limit = MAX_PREVIEW_TOKENS): void {
  tokenStore.clear()
  maxTokensLimit = Math.max(1, limit)
}

/** 注册一段内存中的行内 HTML 代码块，返回沙箱 iframe 可加载的临时 URL。 */
export function registerInlinePreview(req: PreviewInlineRequest): PreviewOpenResult {
  if (!req || typeof req.html !== 'string') return { ok: false, error: 'invalid' }
  const sessionId = typeof req.sessionId === 'string' ? req.sessionId : ''
  const bytes = Buffer.byteLength(req.html, 'utf8')
  if (bytes > MAX_INLINE_HTML_BYTES) return { ok: false, error: 'too-large' }
  const token = putToken({
    kind: 'inline',
    sessionId,
    html: req.html,
    createdAt: Date.now()
  })
  return {
    ok: true,
    token,
    url: `${PREVIEW_SCHEME}://${token}/index.html`,
    name: typeof req.title === 'string' && req.title.trim() ? req.title.trim() : 'index.html'
  }
}

/** 为 present_files 交付的网页文件创建目录级受控预览令牌。 */
export async function openDeliverablePreview(ref: PreviewDeliverableRef): Promise<PreviewOpenResult> {
  if (!ref || typeof ref.sessionId !== 'string' || typeof ref.toolUseId !== 'string') {
    return { ok: false, error: 'invalid' }
  }
  const entryPath = deliveredPath(ref.sessionId, ref.toolUseId, ref.index)
  if (!entryPath) return { ok: false, error: 'not-found' }
  const entryName = basename(entryPath)
  if (previewKindOfName(entryName) !== 'html') return { ok: false, error: 'unsupported' }

  const st = await fs.stat(entryPath).catch(() => null)
  if (!st?.isFile()) return { ok: false, error: 'missing' }
  if (st.size > MAX_ASSET_BYTES) return { ok: false, error: 'too-large' }

  const baseDir = resolve(dirname(entryPath))
  // 入口文件自身若为指向父目录之外的符号链接同样拒绝。
  if (!isWithinDir(entryPath, baseDir)) return { ok: false, error: 'not-found' }

  let sourceCode: string | undefined
  try {
    const raw = await readHeadUtf8(entryPath, MAX_HTML_SOURCE_SNIPPET)
    sourceCode = raw.text
  } catch {
    sourceCode = undefined
  }

  const token = putToken({
    kind: 'deliverable',
    sessionId: ref.sessionId,
    baseDir,
    entryName,
    entryPath: resolve(entryPath),
    createdAt: Date.now()
  })
  return {
    ok: true,
    token,
    url: `${PREVIEW_SCHEME}://${token}/${encodeURIComponent(entryName)}`,
    name: entryName,
    ...(sourceCode !== undefined ? { sourceCode } : {})
  }
}

/** 读取 present_files 交付的 SVG / Mermaid / Markdown 文本成品（严禁任意路径读取）。 */
export async function readDeliverablePreview(ref: PreviewDeliverableRef): Promise<PreviewReadResult> {
  if (!ref || typeof ref.sessionId !== 'string' || typeof ref.toolUseId !== 'string') {
    return { ok: false, error: 'invalid' }
  }
  const entryPath = deliveredPath(ref.sessionId, ref.toolUseId, ref.index)
  if (!entryPath) return { ok: false, error: 'not-found' }
  const name = basename(entryPath)
  const kind = previewKindOfName(name)
  if (!kind || kind === 'html') return { ok: false, error: 'unsupported' }

  const st = await fs.stat(entryPath).catch(() => null)
  if (!st?.isFile()) return { ok: false, error: 'missing' }
  if (kind === 'svg' && st.size > MAX_INLINE_HTML_BYTES) return { ok: false, error: 'too-large' }

  try {
    const limit = kind === 'svg' ? MAX_INLINE_HTML_BYTES : MAX_READ_TEXT_BYTES
    const { text, truncated } = await readHeadUtf8(entryPath, limit, st.size)
    return {
      ok: true,
      kind,
      name,
      content: text,
      size: st.size,
      truncated
    }
  } catch {
    return { ok: false, error: 'missing' }
  }
}

async function readHeadUtf8(
  filePath: string,
  maxBytes: number,
  knownSize?: number
): Promise<{ text: string; truncated: boolean }> {
  const handle = await fs.open(filePath, 'r')
  try {
    const buf = Buffer.alloc(Math.min(maxBytes, knownSize ?? maxBytes))
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
    const text = buf.subarray(0, bytesRead).toString('utf8')
    const total = knownSize ?? (await handle.stat()).size
    return { text, truncated: total > bytesRead }
  } finally {
    await handle.close()
  }
}

function buildHeaders(contentType: string, isHtml: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': contentType,
    'access-control-allow-origin': '*',
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store'
  }
  if (isHtml) headers['content-security-policy'] = PREVIEW_CSP
  return headers
}

function textResponse(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: {
      ...buildHeaders('text/plain; charset=utf-8', false),
      'content-security-policy': PREVIEW_CSP
    }
  })
}

/**
 * 解析并校验交付目录下的相对请求路径：
 * - 返回 { status: 400 }：非法 URL 编码；
 * - 返回 { status: 403 }：包含 .. 越出 baseDir、反斜杠/空字节，或符号链接指向 baseDir 之外；
 * - 返回 { status: 404 }：位于 baseDir 内但目标文件不存在；
 * - 返回 { filePath }：通过全部字面与 realpath 边界检查的普通文件真实路径。
 */
async function resolveDeliverableAsset(
  entry: DeliverableEntry,
  rawPathname: string
): Promise<{ filePath: string; size: number } | { status: 400 | 403 | 404 }> {
  if (rawPathname.includes('\0') || rawPathname.includes('\\')) return { status: 403 }
  const trimmed = rawPathname.replace(/^\/+/, '')
  let decodedRel: string
  try {
    decodedRel = trimmed ? trimmed.split('/').map(decodeURIComponent).join('/') : entry.entryName
  } catch {
    return { status: 400 }
  }
  if (decodedRel.includes('\0') || decodedRel.includes('\\')) return { status: 403 }

  const baseLiteral = resolve(entry.baseDir)
  const candidate = resolve(baseLiteral, decodedRel)
  // 1) 字面路径边界：直接拦截 ../ 逃逸（即使目标不存在也明确回 403）或直接请求根目录本身。
  if (candidate === baseLiteral || !candidate.startsWith(baseLiteral + sep)) {
    return { status: 403 }
  }

  // 2) 检查字面节点是否存在：悬空符号链接若存在但 realpath 失败，按越界可疑链接回 403。
  const lst = await fs.lstat(candidate).catch(() => null)
  if (!lst) {
    // 父目录链中可能含指向外部的符号链接，先用 isWithinDir 校验祖先真实路径。
    if (!isWithinDir(candidate, baseLiteral)) return { status: 403 }
    return { status: 404 }
  }

  const [realBase, realTarget] = await Promise.all([
    fs.realpath(baseLiteral).catch(() => null),
    fs.realpath(candidate).catch(() => null)
  ])
  if (!realBase || !realTarget) {
    return lst.isSymbolicLink() ? { status: 403 } : { status: 404 }
  }
  // 3) 真实路径边界：堵死目录内软链指向宿主机任意文件/目录的穿越。
  if (realTarget === realBase || !realTarget.startsWith(realBase + sep)) {
    return { status: 403 }
  }

  const st = await fs.stat(realTarget).catch(() => null)
  if (!st) return { status: 404 }
  if (!st.isFile()) return { status: 403 }
  return { filePath: realTarget, size: st.size }
}

function hasRootTraversal(rawUrl: string): boolean {
  const m = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]+(\/[^?#]*)?/i.exec(rawUrl)
  const rawPath = m?.[1] ?? ''
  let depth = 0
  for (const seg of rawPath.split('/')) {
    if (!seg || seg === '.') continue
    let decoded = seg
    try {
      decoded = decodeURIComponent(seg)
    } catch {
      return true
    }
    if (decoded === '..') {
      depth -= 1
      if (depth < 0) return true
    } else if (decoded.includes('/') || decoded.includes('\\') || decoded.includes('\0')) {
      return true
    } else {
      depth += 1
    }
  }
  return false
}

/** 注入到行内 HTML 预览末尾的只读高度探针：通过 ResizeObserver 向父窗口单向发送纯数值高度，供消息气泡自适应（160px..480px）。 */
const INLINE_HEIGHT_BRIDGE = `<script data-deva-preview-bridge>
(function(){
  if (window.parent === window) return;
  var last = 0, raf = 0;
  function measure() {
    raf = 0;
    var de = document.documentElement, b = document.body;
    if (!de) return;
    var cs = b ? getComputedStyle(b) : null;
    var margin = cs ? (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0) : 0;
    var bodyH = b ? Math.ceil(Math.max(b.scrollHeight, b.offsetHeight, b.getBoundingClientRect().height) + margin) : 0;
    var rootH = Math.ceil(de.scrollHeight);
    var h = rootH > window.innerHeight + 2 ? Math.max(bodyH, rootH) : (bodyH > 0 ? bodyH : rootH);
    if (h > 0 && Math.abs(h - last) > 1) {
      last = h;
      parent.postMessage({ __devaPreviewHeight: h }, '*');
    }
  }
  function schedule() { if (!raf) raf = requestAnimationFrame(measure); }
  window.addEventListener('load', schedule);
  if (typeof ResizeObserver !== 'undefined') {
    var ro = new ResizeObserver(schedule);
    if (document.documentElement) ro.observe(document.documentElement);
    if (document.body) ro.observe(document.body);
    else window.addEventListener('DOMContentLoaded', function(){ if (document.body) ro.observe(document.body); schedule(); });
  }
  setTimeout(schedule, 60);
  setTimeout(schedule, 300);
})();
</script>`

function withInlineHeightBridge(html: string): string {
  if (/<\/body\s*>/i.test(html)) {
    return html.replace(/<\/body\s*>/i, `${INLINE_HEIGHT_BRIDGE}</body>`)
  }
  if (/<\/html\s*>/i.test(html)) {
    return html.replace(/<\/html\s*>/i, `${INLINE_HEIGHT_BRIDGE}</html>`)
  }
  return `${html}\n${INLINE_HEIGHT_BRIDGE}`
}

/** 处理 deva-preview://<token>/<path> 请求（纯函数入口，便于主进程与自动化测试直接调用）。 */
export async function handlePreviewRequest(req: Request): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return textResponse(405, 'Method Not Allowed')
  }
  let url: URL
  try {
    url = new URL(req.url)
  } catch {
    return textResponse(400, 'Bad Request')
  }
  if (url.protocol !== `${PREVIEW_SCHEME}:`) {
    return textResponse(400, 'Invalid Scheme')
  }
  const token = url.hostname.toLowerCase()
  if (!TOKEN_RE.test(token)) {
    return textResponse(404, 'Preview Not Found')
  }
  const entry = touchToken(token)
  if (!entry) {
    return textResponse(404, 'Preview Expired or Not Found')
  }
  if (hasRootTraversal(req.url)) {
    return textResponse(403, 'Forbidden')
  }

  if (entry.kind === 'inline') {
    const p = url.pathname
    if (p !== '/' && p !== '/index.html') {
      return textResponse(404, 'Inline Resource Not Found')
    }
    const payload = req.method === 'HEAD' ? null : withInlineHeightBridge(entry.html)
    return new Response(payload, {
      status: 200,
      headers: buildHeaders('text/html; charset=utf-8', true)
    })
  }

  const resolved = await resolveDeliverableAsset(entry, url.pathname)
  if ('status' in resolved) {
    const msg =
      resolved.status === 403
        ? 'Forbidden'
        : resolved.status === 400
          ? 'Bad Request'
          : 'Not Found'
    return textResponse(resolved.status, msg)
  }
  if (resolved.size > MAX_ASSET_BYTES) {
    return textResponse(413, 'Payload Too Large')
  }

  const ext = extname(resolved.filePath).toLowerCase()
  const isHtml = ext === '.html' || ext === '.htm' || ext === '.svg'
  const mime = MIME_BY_EXT[ext] ?? 'application/octet-stream'
  if (req.method === 'HEAD') {
    return new Response(null, { status: 200, headers: buildHeaders(mime, isHtml) })
  }
  try {
    const bytes = await fs.readFile(resolved.filePath)
    return new Response(bytes, { status: 200, headers: buildHeaders(mime, isHtml) })
  } catch {
    return textResponse(404, 'Not Found')
  }
}

/** 在 app.whenReady() 之后注册 deva-preview:// 协议处理器与 preview:* IPC。 */
export function registerPreviewProtocolAndIpc(): void {
  protocol.handle(PREVIEW_SCHEME, (req) => handlePreviewRequest(req))

  ipcMain.handle(
    'preview:register-inline',
    (_e, req: unknown): PreviewOpenResult => registerInlinePreview(req as PreviewInlineRequest)
  )

  ipcMain.handle(
    'preview:open-deliverable',
    (_e, ref: unknown): Promise<PreviewOpenResult> =>
      openDeliverablePreview(ref as PreviewDeliverableRef)
  )

  ipcMain.handle(
    'preview:read-deliverable',
    (_e, ref: unknown): Promise<PreviewReadResult> =>
      readDeliverablePreview(ref as PreviewDeliverableRef)
  )
}
