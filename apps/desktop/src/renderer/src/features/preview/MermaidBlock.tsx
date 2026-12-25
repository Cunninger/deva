import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Loader2, Minus, Plus } from 'lucide-react'
import { useI18n } from '../../i18n/i18n'
import { sanitizeSvg, svgToDataUri } from './svg-sanitize'
import { ZOOM_MAX, ZOOM_MIN, ZOOM_STEP, clampZoom } from './SvgPreview'

/**
 * 按需异步加载的 Mermaid 流程图组件（动态 import('mermaid')，首屏冷启动 0 KB 额外体积）。
 *
 * 特性：
 * - securityLevel: 'strict' + sanitizeSvg() + <img data:image/svg+xml> 三重隔离，零 dangerouslySetInnerHTML；
 * - 自动监听根元素 data-theme 切换（'dark' | 'default'）；
 * - 流式生成期间 280ms 防抖渲染并保持上一帧已成功图形；若首行（如 "flowchart TD"）曾渲染成功而中途/末尾出现语法错误，
 *   在流式停顿宽限期（850ms）内继续保帧防闪烁，超过宽限期仍报错则落定展示语法错误提示与原始源码。
 */

const STREAM_DEBOUNCE_MS = 280
const ERROR_SETTLE_MS = 850

type MermaidApi = typeof import('mermaid')
let mermaidLoader: Promise<MermaidApi> | null = null

function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidLoader) {
    mermaidLoader = import('mermaid')
  }
  return mermaidLoader
}

function isDarkTheme(): boolean {
  if (typeof document === 'undefined') return false
  const attr = document.documentElement.getAttribute('data-theme')
  if (attr === 'dark') return true
  if (attr === 'light') return false
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
}

function useThemeDark(): boolean {
  const [dark, setDark] = useState<boolean>(isDarkTheme)
  useEffect(() => {
    const update = (): void => setDark(isDarkTheme())
    const mo = new MutationObserver(update)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    mq?.addEventListener?.('change', update)
    return () => {
      mo.disconnect()
      mq?.removeEventListener?.('change', update)
    }
  }, [])
  return dark
}

function MermaidFloatingTools({
  zoom,
  busy,
  onZoomChange
}: {
  zoom: number
  busy: boolean
  onZoomChange: (next: number) => void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <div className="pv-floating-tools">
      {busy && <span className="pv-updating-pill">{t('preview.mermaidUpdating')}</span>}
      <button
        type="button"
        className="pv-toolbtn"
        title={t('preview.zoomOut')}
        aria-label={t('preview.zoomOut')}
        disabled={zoom <= ZOOM_MIN}
        onClick={() => onZoomChange(clampZoom(zoom - ZOOM_STEP))}
      >
        <Minus size={12} />
      </button>
      <button
        type="button"
        className="pv-toolbtn pv-toolbtn--pct"
        title={t('preview.zoomReset')}
        aria-label={t('preview.zoomReset')}
        onClick={() => onZoomChange(100)}
      >
        {zoom}%
      </button>
      <button
        type="button"
        className="pv-toolbtn"
        title={t('preview.zoomIn')}
        aria-label={t('preview.zoomIn')}
        disabled={zoom >= ZOOM_MAX}
        onClick={() => onZoomChange(clampZoom(zoom + ZOOM_STEP))}
      >
        <Plus size={12} />
      </button>
    </div>
  )
}

let mermaidSeq = 0

export function MermaidBlock({
  code,
  zoom: controlledZoom,
  compact = false
}: {
  code: string
  zoom?: number
  compact?: boolean
}): React.JSX.Element {
  const { t } = useI18n()
  const dark = useThemeDark()
  const [innerZoom, setInnerZoom] = useState(100)
  const zoom = controlledZoom ?? innerZoom

  const [rendered, setRendered] = useState<{ uri: string; width?: number } | null>(null)
  const renderedRef = useRef(rendered)
  renderedRef.current = rendered
  const [updating, setUpdating] = useState(true)
  const [failed, setFailed] = useState(false)
  const [settledFailed, setSettledFailed] = useState(false)
  const firstRunRef = useRef(true)

  useEffect(() => {
    const trimmed = code.trim()
    if (!trimmed) {
      setUpdating(false)
      setFailed(true)
      setSettledFailed(true)
      return
    }

    let cancelled = false
    let settleTimer: number | null = null
    setUpdating(true)
    setSettledFailed(false)

    const delay = firstRunRef.current ? 16 : STREAM_DEBOUNCE_MS
    firstRunRef.current = false

    const timer = window.setTimeout(() => {
      const renderId = `mmd-${++mermaidSeq}`
      void loadMermaid()
        .then(async (mod) => {
          const api = mod.default ?? mod
          const res = await api.render(renderId, trimmed, {
            config: {
              startOnLoad: false,
              securityLevel: 'strict',
              theme: dark ? 'dark' : 'default'
            }
          })
          if (cancelled) return
          const cleaned = sanitizeSvg(res.svg)
          if (!cleaned) throw new Error('Invalid Mermaid SVG output')
          setRendered({
            uri: svgToDataUri(cleaned),
            width: typeof res.width === 'number' && res.width > 0 ? res.width : undefined
          })
          setFailed(false)
          setSettledFailed(false)
          setUpdating(false)
        })
        .catch(() => {
          if (cancelled) return
          setFailed(true)
          setUpdating(false)
          if (!renderedRef.current) {
            setSettledFailed(true)
          } else {
            // 此前曾成功渲染过（如流式首行 "flowchart TD"）：留出流式续写宽限期，超时无新字符则落定展示语法错误与源码。
            settleTimer = window.setTimeout(() => {
              if (!cancelled) setSettledFailed(true)
            }, ERROR_SETTLE_MS)
          }
        })
    }, delay)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      if (settleTimer !== null) window.clearTimeout(settleTimer)
    }
  }, [code, dark])

  if (!rendered && updating) {
    return (
      <div className="pv-status pv-status--inline">
        <Loader2 size={15} className="spin" />
        <span>{t('preview.mermaidLoading')}</span>
      </div>
    )
  }

  if (failed && (!rendered || settledFailed)) {
    return (
      <div className="pv-fallback">
        <div className="pv-fallback__banner">
          <AlertTriangle size={13} />
          <span>{t('preview.mermaidError')}</span>
        </div>
        <pre className="md-code__body">
          <code>{code}</code>
        </pre>
      </div>
    )
  }

  const baseMaxWidth = rendered?.width ? `${Math.round((rendered.width * zoom) / 100)}px` : undefined
  const holdingTransientError = failed && !settledFailed

  return (
    <div className={`pv-stage pv-stage--auto${compact ? ' is-compact' : ' is-full'}`}>
      {controlledZoom === undefined && (
        <MermaidFloatingTools
          zoom={zoom}
          busy={updating || holdingTransientError}
          onZoomChange={setInnerZoom}
        />
      )}
      <div className="pv-stage__scroll">
        <div
          className="pv-stage__canvas is-mermaid"
          style={
            baseMaxWidth
              ? { width: baseMaxWidth, maxWidth: zoom <= 100 ? '100%' : 'none' }
              : { width: `${zoom}%` }
          }
        >
          {rendered && (
            <img
              className="pv-svg__img"
              src={rendered.uri}
              alt="Mermaid Diagram"
              draggable={false}
            />
          )}
        </div>
      </div>
    </div>
  )
}
