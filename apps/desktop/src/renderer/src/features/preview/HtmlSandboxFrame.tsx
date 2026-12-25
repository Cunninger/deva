import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Loader2, RotateCw } from 'lucide-react'
import type { PreviewOpenError } from '../../../../shared/preview'
import { useI18n } from '../../i18n/i18n'

/**
 * 隔离源 HTML 沙箱视图（deva-preview://<临时令牌>/...）。
 *
 * 安全不变式：
 * - sandbox 仅开启 "allow-scripts"，绝不添加 allow-same-origin / allow-popups / allow-top-navigation；
 * - iframe 运行在独立不透明 null 源，无法访问 window.parent.deva、Cookie、localStorage 或发起弹窗/顶层跳转；
 * - 底色固定 #ffffff + color-scheme: light（对齐手机端 commit 447c113），防止深色主题下未设底色的网页黑字透底；
 * - 消息流内嵌模式（compact）：流式生长期间按 450ms 静默防抖保帧（不逐 token 重载闪白），并通过严格校验
 *   ev.source === iframeRef.current?.contentWindow 且 ev.origin === 'null' 的纯数值 postMessage 自适应高度（160px..480px）。
 */

const INLINE_STREAM_DEBOUNCE_MS = 450
const INLINE_HTML_DEFAULT_H = 340
const INLINE_HTML_MIN_H = 160
const INLINE_HTML_MAX_H = 480

/** 判断 HTML 片段是否存在尚未闭合的顶层结构标签（用于识别仍在流式输出中的首次挂载）。 */
function hasUnclosedStructureTag(html: string): boolean {
  for (const tag of ['html', 'body', 'script', 'style', 'svg']) {
    const opens = (html.match(new RegExp(`<${tag}(?=[\\s>])`, 'gi')) ?? []).length
    const closes = (html.match(new RegExp(`</${tag}\\s*>`, 'gi')) ?? []).length
    if (opens > closes) return true
  }
  return false
}

export type HtmlSandboxSource =
  | {
      mode: 'inline'
      sessionId: string
      html: string
      title?: string
    }
  | {
      mode: 'deliverable'
      sessionId: string
      toolUseId: string
      index: number
      title?: string
      onSourceLoaded?: (code: string) => void
    }

export function HtmlSandboxFrame({
  source,
  reloadNonce = 0,
  compact = false
}: {
  source: HtmlSandboxSource
  reloadNonce?: number
  /** 消息气泡内嵌紧凑模式：启用流式防抖保帧与 160px..480px 安全高度自适应。 */
  compact?: boolean
}): React.JSX.Element {
  const { t } = useI18n()
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<PreviewOpenError | null>(null)
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState(false)
  const [localReload, setLocalReload] = useState(0)
  const [inlineHeight, setInlineHeight] = useState(INLINE_HTML_DEFAULT_H)
  const firstMountRef = useRef(true)
  const urlRef = useRef<string | null>(null)
  urlRef.current = url

  const mode = source.mode
  const sessionId = source.sessionId
  const inlineHtml = mode === 'inline' ? source.html : ''
  const toolUseId = mode === 'deliverable' ? source.toolUseId : ''
  const fileIndex = mode === 'deliverable' ? source.index : -1
  const title = source.title ?? 'HTML Preview'
  const onSourceLoaded = mode === 'deliverable' ? source.onSourceLoaded : undefined
  const effectiveReload = reloadNonce + localReload

  useEffect(() => {
    let alive = true
    const isInitial = firstMountRef.current
    firstMountRef.current = false

    // 流式防抖：行内代码块首次挂载若结构已闭合则立即注册，若结构未闭合或后续连续流式追加则等待 450ms 落定后再换帧。
    const shouldDebounce =
      mode === 'inline' && (!isInitial || hasUnclosedStructureTag(inlineHtml))
    const delay = shouldDebounce ? INLINE_STREAM_DEBOUNCE_MS : 0

    if (!urlRef.current) setLoading(true)
    else setUpdating(true)
    setError(null)

    const timer = window.setTimeout(() => {
      const promise =
        mode === 'inline'
          ? window.deva.preview.registerInline({ sessionId, html: inlineHtml, title })
          : window.deva.preview.openDeliverable({ sessionId, toolUseId, index: fileIndex })

      void promise
        .then((res) => {
          if (!alive) return
          if (!res.ok) {
            setUrl(null)
            setError(res.error)
            setLoading(false)
            setUpdating(false)
            return
          }
          setUrl(res.url)
          if (res.sourceCode !== undefined) onSourceLoaded?.(res.sourceCode)
          setLoading(false)
          setUpdating(false)
        })
        .catch(() => {
          if (!alive) return
          setUrl(null)
          setError('invalid')
          setLoading(false)
          setUpdating(false)
        })
    }, delay)

    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [effectiveReload, fileIndex, inlineHtml, mode, onSourceLoaded, sessionId, title, toolUseId])

  // 行内紧凑模式：仅监听来自当前沙箱 iframe 实例（不透明 'null' 源）的纯数值高度通知并夹取至 160px..480px。
  useEffect(() => {
    if (!compact) return
    const onMessage = (ev: MessageEvent): void => {
      const win = iframeRef.current?.contentWindow
      if (!win || ev.source !== win) return
      if (ev.origin !== 'null') return
      const data = ev.data as { __devaPreviewHeight?: unknown } | null
      if (!data || typeof data !== 'object') return
      const raw = data.__devaPreviewHeight
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return
      const clamped = Math.min(INLINE_HTML_MAX_H, Math.max(INLINE_HTML_MIN_H, Math.ceil(raw)))
      setInlineHeight((prev) => (Math.abs(prev - clamped) > 1 ? clamped : prev))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [compact])

  if (loading && !url) {
    return (
      <div className={`pv-status${compact ? ' pv-status--inline' : ''}`}>
        <Loader2 size={compact ? 15 : 18} className="spin" />
        <span>{t('preview.loading')}</span>
      </div>
    )
  }

  if (error || !url) {
    const msg =
      error === 'missing'
        ? t('preview.missing')
        : error === 'too-large'
          ? t('preview.tooLarge')
          : t('preview.loadFailed')
    return (
      <div className={`pv-status is-error${compact ? ' pv-status--inline' : ''}`}>
        <AlertTriangle size={compact ? 15 : 18} />
        <span>{msg}</span>
      </div>
    )
  }

  return (
    <div
      className={`pv-html${compact ? ' is-compact' : ''}`}
      style={compact ? { height: `${inlineHeight}px` } : undefined}
    >
      {compact && (
        <div className="pv-floating-tools">
          {updating && <span className="pv-updating-pill">{t('preview.mermaidUpdating')}</span>}
          <button
            type="button"
            className="pv-toolbtn"
            title={t('preview.reload')}
            aria-label={t('preview.reload')}
            onClick={() => setLocalReload((n) => n + 1)}
          >
            <RotateCw size={12} />
          </button>
        </div>
      )}
      <iframe
        ref={iframeRef}
        key={`${url}#${effectiveReload}`}
        className="pv-html__frame"
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        src={url}
      />
    </div>
  )
}
