import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ExternalLink,
  Eye,
  FileDiff,
  Grid,
  Loader2,
  MessageSquareQuote,
  Minus,
  Plus,
  RotateCw,
  Sun,
  X
} from 'lucide-react'
import type { PreviewOpenError } from '../../../shared/preview'
import { useToast } from '../components/ToastProvider'
import { CopyButton, Markdown } from '../features/chat/Markdown'
import { HtmlSandboxFrame } from '../features/preview/HtmlSandboxFrame'
import { MermaidBlock } from '../features/preview/MermaidBlock'
import {
  usePreview,
  type PreviewTarget,
  type RightDockTab
} from '../features/preview/PreviewContext'
import {
  SvgPreview,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  clampZoom,
  type SvgBgMode
} from '../features/preview/SvgPreview'
import '../features/preview/preview.css'
import { useI18n } from '../i18n/i18n'
import {
  PREVIEW_DEFAULT,
  ResizeHandle,
  clampPreview,
  loadLayout,
  saveLayout
} from './resizable'
import { SideChatPane, type SideChatController } from './SideChatPane'
import { WorkspaceDiffPane } from './WorkspaceDiffPane'

/**
 * 右侧共享槽位（RightSideDock）与轻量 Artifacts 实时预览抽屉（ArtifactPreviewPane）。
 *
 * 布局共存策略：
 * - 与 SideChatPane 共享 .cf-convwrap 的唯一右侧列（避免双右侧栏把主对话挤压到无法阅读）；
 * - 任一唤起时自动切到对应视图；二者同时持有活跃内容时在面板头部显示「预览 | 侧边提问」双标签胶囊，
 *   点击即可无损来回切换，双方的上下文、输入草稿与预览状态均原样保留。
 */

function RightDockTabs({
  tabs,
  active,
  onSelect
}: {
  tabs: RightDockTab[]
  active: RightDockTab
  onSelect: (tab: RightDockTab) => void
}): React.JSX.Element {
  const { t } = useI18n()
  const meta: Record<RightDockTab, { icon: React.ReactNode; label: string }> = {
    changes: { icon: <FileDiff size={13} />, label: t('preview.tabChanges') },
    preview: { icon: <Eye size={13} />, label: t('preview.tabPreview') },
    sidechat: { icon: <MessageSquareQuote size={13} />, label: t('preview.tabSideChat') }
  }
  return (
    <div className="cf-rightpane__tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab}
          type="button"
          role="tab"
          aria-selected={active === tab}
          className={`cf-rightpane__tab${active === tab ? ' is-active' : ''}`}
          onClick={() => onSelect(tab)}
        >
          {meta[tab].icon}
          <span>{meta[tab].label}</span>
        </button>
      ))}
    </div>
  )
}

export function RightSideDock({
  sideChat,
  viewportW,
  leftOccupied
}: {
  sideChat: SideChatController
  viewportW: number
  leftOccupied: number
}): React.JSX.Element | null {
  const preview = usePreview()
  const lastFocusNonceRef = useRef(sideChat.focusNonce)

  // 用户通过划词悬浮条触发「在侧边聊天中提问」时，自动将共享右侧槽位切到侧边提问（不销毁已打开的预览或变更审阅）。
  useEffect(() => {
    if (sideChat.focusNonce !== lastFocusNonceRef.current) {
      lastFocusNonceRef.current = sideChat.focusNonce
      if (sideChat.thread.open) {
        preview.notifySideChatOpened()
      }
    }
  }, [preview, sideChat.focusNonce, sideChat.thread.open])

  const changesOpen = preview.state.changesOpen
  const previewOpen = preview.state.open && preview.state.target !== null
  const sideChatOpen = sideChat.thread.open

  const availableTabs: RightDockTab[] = []
  if (changesOpen) availableTabs.push('changes')
  if (previewOpen) availableTabs.push('preview')
  if (sideChatOpen) availableTabs.push('sidechat')

  if (availableTabs.length === 0) return null

  const activeTab: RightDockTab = availableTabs.includes(preview.state.activeTab)
    ? preview.state.activeTab
    : availableTabs[0]

  const switcher =
    availableTabs.length >= 2 ? (
      <RightDockTabs tabs={availableTabs} active={activeTab} onSelect={preview.setRightTab} />
    ) : undefined

  const target = preview.state.target

  return (
    <>
      {changesOpen && (
        <WorkspaceDiffPane
          viewportW={viewportW}
          leftOccupied={leftOccupied}
          headerLead={switcher}
          hidden={activeTab !== 'changes'}
          onClose={preview.closeChanges}
        />
      )}
      {previewOpen && target && (
        <ArtifactPreviewPane
          target={target}
          viewportW={viewportW}
          leftOccupied={leftOccupied}
          headerLead={switcher}
          hidden={activeTab !== 'preview'}
          onClose={preview.closePreview}
        />
      )}
      {sideChatOpen && (
        <SideChatPane
          controller={sideChat}
          viewportW={viewportW}
          leftOccupied={leftOccupied}
          headerLead={switcher}
          hidden={activeTab !== 'sidechat'}
        />
      )}
    </>
  )
}

interface LoadedPreviewContent {
  activeCode: string
  truncated: boolean
  loading: boolean
  error: PreviewOpenError | null
  setHtmlSource: (code: string) => void
}

/** 按预览目标（行内代码或交付文件）异步加载源码与错误状态。 */
function usePreviewContent(target: PreviewTarget, reloadNonce: number): LoadedPreviewContent {
  const [delivText, setDelivText] = useState<string>('')
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<PreviewOpenError | null>(null)

  useEffect(() => {
    setError(null)
    setTruncated(false)
    if (target.source === 'deliverable' && target.kind === 'html') {
      setDelivText('')
      setLoading(false)
    }
  }, [target.id, target.kind, target.source])

  useEffect(() => {
    if (target.source === 'inline') {
      setDelivText(target.code)
      setLoading(false)
    }
  }, [target.source, target.source === 'inline' ? target.code : ''])

  useEffect(() => {
    if (target.source !== 'deliverable' || target.kind === 'html') return
    let alive = true
    setLoading(true)
    setError(null)

    void window.deva.preview
      .readDeliverable({
        sessionId: target.sessionId,
        toolUseId: target.toolUseId,
        index: target.index
      })
      .then((res) => {
        if (!alive) return
        if (!res.ok) {
          setError(res.error)
          setDelivText('')
          setLoading(false)
          return
        }
        setDelivText(res.content)
        setTruncated(res.truncated)
        setLoading(false)
      })
      .catch(() => {
        if (!alive) return
        setError('invalid')
        setLoading(false)
      })

    return () => {
      alive = false
    }
  }, [
    reloadNonce,
    target.kind,
    target.sessionId,
    target.source,
    target.source === 'deliverable' ? target.index : -1,
    target.source === 'deliverable' ? target.toolUseId : ''
  ])

  return {
    activeCode: target.source === 'inline' ? target.code : delivText,
    truncated,
    loading,
    error,
    setHtmlSource: setDelivText
  }
}

function PreviewPaneToolbar({
  target,
  viewMode,
  onViewMode,
  zoom,
  onZoom,
  bgMode,
  onCycleBg,
  activeCode,
  loading,
  showInlineTitle
}: {
  target: PreviewTarget
  viewMode: 'preview' | 'code'
  onViewMode: (mode: 'preview' | 'code') => void
  zoom: number
  onZoom: (next: number) => void
  bgMode: SvgBgMode
  onCycleBg: () => void
  activeCode: string
  loading: boolean
  showInlineTitle: boolean
}): React.JSX.Element {
  const { t } = useI18n()
  const isDiagram = target.kind === 'svg' || target.kind === 'mermaid'
  const bgLabel =
    bgMode === 'light'
      ? t('preview.bgLight')
      : bgMode === 'grid'
        ? t('preview.bgGrid')
        : t('preview.bgAuto')

  return (
    <div className="cf-rightpane__toolbar">
      <div className="cf-rightpane__tools">
        <div className="md-code__seg" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'preview'}
            className={`md-code__segbtn${viewMode === 'preview' ? ' is-active' : ''}`}
            onClick={() => onViewMode('preview')}
          >
            {t('preview.tabPreview')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'code'}
            className={`md-code__segbtn${viewMode === 'code' ? ' is-active' : ''}`}
            disabled={!activeCode && loading}
            onClick={() => onViewMode('code')}
          >
            {t('preview.tabCode')}
          </button>
        </div>
        {showInlineTitle && (
          <span
            className="cf-rightpane__name"
            style={{ fontSize: '12px', color: 'var(--fg-muted)', marginLeft: 4 }}
            title={target.title}
          >
            {target.title}
          </span>
        )}
      </div>

      <div className="cf-rightpane__tools">
        {viewMode === 'preview' && target.kind === 'svg' && (
          <button
            type="button"
            className="pv-toolbtn"
            title={bgLabel}
            aria-label={bgLabel}
            onClick={onCycleBg}
          >
            {bgMode === 'grid' ? <Grid size={13} /> : <Sun size={13} />}
          </button>
        )}
        {viewMode === 'preview' && isDiagram && (
          <>
            <button
              type="button"
              className="pv-toolbtn"
              title={t('preview.zoomOut')}
              aria-label={t('preview.zoomOut')}
              disabled={zoom <= ZOOM_MIN}
              onClick={() => onZoom(clampZoom(zoom - ZOOM_STEP))}
            >
              <Minus size={12} />
            </button>
            <button
              type="button"
              className="pv-toolbtn pv-toolbtn--pct"
              title={t('preview.zoomReset')}
              aria-label={t('preview.zoomReset')}
              onClick={() => onZoom(100)}
            >
              {zoom}%
            </button>
            <button
              type="button"
              className="pv-toolbtn"
              title={t('preview.zoomIn')}
              aria-label={t('preview.zoomIn')}
              disabled={zoom >= ZOOM_MAX}
              onClick={() => onZoom(clampZoom(zoom + ZOOM_STEP))}
            >
              <Plus size={12} />
            </button>
          </>
        )}
        {activeCode && <CopyButton getText={() => activeCode} />}
      </div>
    </div>
  )
}

function PreviewPaneBody({
  target,
  viewMode,
  content,
  zoom,
  bgMode,
  reloadNonce
}: {
  target: PreviewTarget
  viewMode: 'preview' | 'code'
  content: LoadedPreviewContent
  zoom: number
  bgMode: SvgBgMode
  reloadNonce: number
}): React.JSX.Element {
  const { t } = useI18n()
  const { activeCode, loading, error, truncated, setHtmlSource } = content

  return (
    <div className="cf-rightpane__body">
      {viewMode === 'code' ? (
        <pre className="cf-rightpane__code">
          <code>{activeCode}</code>
        </pre>
      ) : target.kind === 'html' ? (
        <HtmlSandboxFrame
          source={
            target.source === 'inline'
              ? {
                  mode: 'inline',
                  sessionId: target.sessionId,
                  html: target.code,
                  title: target.title
                }
              : {
                  mode: 'deliverable',
                  sessionId: target.sessionId,
                  toolUseId: target.toolUseId,
                  index: target.index,
                  title: target.title,
                  onSourceLoaded: setHtmlSource
                }
          }
          reloadNonce={reloadNonce}
        />
      ) : loading ? (
        <div className="pv-status">
          <Loader2 size={18} className="spin" />
          <span>{t('preview.loading')}</span>
        </div>
      ) : error ? (
        <div className="pv-status is-error">
          <AlertTriangle size={18} />
          <span>
            {error === 'missing'
              ? t('preview.missing')
              : error === 'too-large'
                ? t('preview.tooLarge')
                : t('preview.loadFailed')}
          </span>
        </div>
      ) : target.kind === 'svg' ? (
        <SvgPreview code={activeCode} zoom={zoom} bgMode={bgMode} />
      ) : target.kind === 'mermaid' ? (
        <MermaidBlock code={activeCode} zoom={zoom} />
      ) : (
        <div className="cf-rightpane__md">
          <Markdown text={activeCode} />
        </div>
      )}
      {truncated && <div className="cf-rightpane__note">{t('preview.truncated')}</div>}
    </div>
  )
}

export function ArtifactPreviewPane({
  target,
  viewportW,
  leftOccupied,
  headerLead,
  hidden = false,
  onClose
}: {
  target: PreviewTarget
  viewportW: number
  leftOccupied: number
  headerLead?: React.ReactNode
  /** 切换到侧边提问标签时保持挂载并隐藏，避免卸载沙箱 iframe 或丢失缩放/代码标签状态。 */
  hidden?: boolean
  onClose: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const toast = useToast()

  const [width, setWidth] = useState<number>(() => loadLayout().previewWidth ?? PREVIEW_DEFAULT)
  const widthRef = useRef(width)
  widthRef.current = width
  const shownWidth = clampPreview(width, viewportW, leftOccupied)

  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview')
  const [reloadNonce, setReloadNonce] = useState(0)
  const [zoom, setZoom] = useState(100)
  const [bgMode, setBgMode] = useState<SvgBgMode>('auto')

  useEffect(() => {
    setViewMode('preview')
    setZoom(100)
  }, [target.id])

  const content = usePreviewContent(target, reloadNonce)
  const canOpenExternal = target.source === 'deliverable' && target.openable !== false

  const openExternal = (): void => {
    if (target.source !== 'deliverable') return
    void window.deva.deliverables
      .open(target.sessionId, target.toolUseId, target.index)
      .catch(() => ({ ok: false }))
      .then((r) => {
        if (!r.ok) toast.show({ variant: 'error', message: t('chat.deliver.openFailed') })
      })
  }

  return (
    <aside className="cf-rightpane" hidden={hidden} style={{ width: `${shownWidth}px` }}>
      <ResizeHandle
        axis="x"
        invert
        value={shownWidth}
        className="cf-sidechat__resizer"
        title={t('preview.resize')}
        onChange={(v) => setWidth(clampPreview(v, viewportW, leftOccupied))}
        onCommit={() => saveLayout({ previewWidth: widthRef.current })}
        onReset={() => {
          setWidth(PREVIEW_DEFAULT)
          saveLayout({ previewWidth: undefined })
        }}
      />

      <header className="cf-rightpane__head">
        {headerLead ?? (
          <div className="cf-rightpane__title">
            <Eye size={15} />
            <span className="cf-rightpane__name" title={target.title}>
              {target.title || t('preview.title')}
            </span>
            {target.kind === 'html' && (
              <span className="cf-rightpane__badge">{t('preview.sandboxBadge')}</span>
            )}
          </div>
        )}
        <div className="cf-sidechat__actions">
          <button
            type="button"
            className="cf-sidechat__iconbtn"
            title={t('preview.reload')}
            aria-label={t('preview.reload')}
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            <RotateCw size={14} />
          </button>
          {canOpenExternal && (
            <button
              type="button"
              className="cf-sidechat__iconbtn"
              title={t('preview.openExternal')}
              aria-label={t('preview.openExternal')}
              onClick={openExternal}
            >
              <ExternalLink size={14} />
            </button>
          )}
          <button
            type="button"
            className="cf-sidechat__iconbtn"
            title={t('preview.close')}
            aria-label={t('preview.close')}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <PreviewPaneToolbar
        target={target}
        viewMode={viewMode}
        onViewMode={setViewMode}
        zoom={zoom}
        onZoom={setZoom}
        bgMode={bgMode}
        onCycleBg={() =>
          setBgMode((prev) => (prev === 'auto' ? 'light' : prev === 'light' ? 'grid' : 'auto'))
        }
        activeCode={content.activeCode}
        loading={content.loading}
        showInlineTitle={Boolean(headerLead)}
      />

      <PreviewPaneBody
        target={target}
        viewMode={viewMode}
        content={content}
        zoom={zoom}
        bgMode={bgMode}
        reloadNonce={reloadNonce}
      />
    </aside>
  )
}
