/**
 * 桌面端轻量 Artifacts 实时预览（HTML / Mermaid / SVG / Markdown）跨进程协议与扩展名分类。
 */

export type PreviewKind = 'html' | 'svg' | 'mermaid' | 'markdown'

export interface PreviewInlineRequest {
  /** 关联的会话 ID（会话删除时按 ID 一并吊销临时令牌）。 */
  sessionId: string
  /** 待渲染的 HTML 源码。 */
  html: string
  /** 可选标题。 */
  title?: string
}

export interface PreviewDeliverableRef {
  /** 仅传会话 ID + present_files 工具调用 ID + 文件序号，由主进程经 deliveredPath 解析真实路径。 */
  sessionId: string
  toolUseId: string
  index: number
}

export type PreviewOpenError = 'not-found' | 'missing' | 'unsupported' | 'too-large' | 'invalid'

export type PreviewOpenResult =
  | { ok: true; url: string; token: string; name?: string; sourceCode?: string }
  | { ok: false; error: PreviewOpenError }

export type PreviewReadResult =
  | {
      ok: true
      kind: Exclude<PreviewKind, 'html'>
      name: string
      content: string
      size: number
      truncated: boolean
    }
  | { ok: false; error: PreviewOpenError }

const EXT_TO_KIND: Record<string, PreviewKind> = {
  '.html': 'html',
  '.htm': 'html',
  '.svg': 'svg',
  '.mmd': 'mermaid',
  '.mermaid': 'mermaid',
  '.md': 'markdown',
  '.markdown': 'markdown'
}

/** 按文件名后缀判定应用内预览类型；不支持应用内预览的返回 null。 */
export function previewKindOfName(name: string): PreviewKind | null {
  const idx = name.lastIndexOf('.')
  if (idx < 0) return null
  return EXT_TO_KIND[name.slice(idx).toLowerCase()] ?? null
}

/** 判断一段 HTML 代码块是否包含可渲染的标签内容（排除纯注释或尚未输出任何标签的空白残片）。 */
export function isRenderableHtmlSnippet(code?: string): boolean {
  if (!code) return false
  const stripped = code.replace(/<!--[\s\S]*?-->/g, '').trim()
  if (!stripped) return false
  return /<(?:!doctype\b|[a-zA-Z][\w:-]*)(?=[\s/>])[^>]*>/i.test(stripped)
}

/** 按 Markdown 围栏代码块语言标识（及代码内容）判定内嵌实时预览类型。 */
export function previewKindOfFence(lang?: string, code?: string): Exclude<PreviewKind, 'markdown'> | null {
  const norm = (lang ?? '').trim().toLowerCase()
  if (norm === 'mermaid' || norm === 'mmd') return 'mermaid'
  if (norm === 'svg') return 'svg'
  if (norm === 'html' || norm === 'htm') {
    return code === undefined || isRenderableHtmlSnippet(code) ? 'html' : null
  }
  if (norm === 'xml' && code && /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(code)) {
    return 'svg'
  }
  return null
}
