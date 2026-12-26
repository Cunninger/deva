import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  Eye,
  File,
  FileDiff,
  FolderOpen,
  Loader2,
  Package,
  RefreshCw,
  X
} from 'lucide-react'
import type {
  GitDiffLine,
  GitReviewFile,
  GitWorkspaceSummary,
  SessionDeliverableItem
} from '../../../preload'
import { previewKindOfName } from '../../../shared/preview'
import { usePreview } from '../features/preview/PreviewContext'
import { useI18n } from '../i18n/i18n'
import { useChatState } from '../store/chat'
import { useToast } from '../components/ToastProvider'
import { onGitWorkspaceChanged } from './git-events'
import {
  PREVIEW_DEFAULT,
  ResizeHandle,
  clampPreview,
  loadLayout,
  saveLayout
} from './resizable'
import './workspace-diff-pane.css'

function formatSize(n: number | null): string {
  if (n === null) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function letterClass(f: GitReviewFile): string {
  if (f.conflicted) return 'is-warn'
  if (f.untracked || f.letter === 'A') return 'is-add'
  if (f.letter === 'D') return 'is-del'
  return ''
}

function DiffLinesView({
  lines,
  loading,
  emptyLabel
}: {
  lines: GitDiffLine[] | undefined
  loading: boolean
  emptyLabel: string
}): React.JSX.Element {
  if (loading || !lines) {
    return (
      <div className="wdp__loading">
        <Loader2 size={13} className="spin" />
        <span>…</span>
      </div>
    )
  }
  if (lines.length === 0) {
    return <div className="wdp__loading">{emptyLabel}</div>
  }
  return (
    <div className="wdp__diff">
      {lines.map((line, i) => {
        if (line.type === 'hunk') {
          return (
            <div key={i} className="wdp__row is-hunk">
              {line.text}
            </div>
          )
        }
        const cls = line.type === 'add' ? ' is-add' : line.type === 'del' ? ' is-del' : ''
        const sign = line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '
        return (
          <div key={i} className={`wdp__row${cls}`}>
            <span className="wdp__ln">{line.oldNo ?? ''}</span>
            <span className="wdp__ln">{line.newNo ?? ''}</span>
            <span className="wdp__sign">{sign}</span>
            <span className="wdp__text">{line.text}</span>
          </div>
        )
      })}
    </div>
  )
}

function FileDiffCard({
  file,
  expanded,
  lines,
  loading,
  onToggle,
  emptyLabel
}: {
  file: GitReviewFile
  expanded: boolean
  lines: GitDiffLine[] | undefined
  loading: boolean
  onToggle: () => void
  emptyLabel: string
}): React.JSX.Element {
  return (
    <div className="wdp__card">
      <button
        type="button"
        className="wdp__card-head"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <span className="wdp__caret">
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
        <span className={`wdp__letter ${letterClass(file)}`}>{file.letter}</span>
        <span className="wdp__file" title={file.rel}>
          <span className="wdp__name">{file.name}</span>
          {file.dir && <span className="wdp__dir">{file.dir}</span>}
        </span>
        {file.binary ? (
          <span className="wdp__bin">BIN</span>
        ) : (
          <span className="wdp__stat">
            {file.additions > 0 && <span className="wdp__stat-add">+{file.additions}</span>}
            {file.deletions > 0 && <span className="wdp__stat-del">−{file.deletions}</span>}
          </span>
        )}
      </button>
      {expanded && <DiffLinesView lines={lines} loading={loading} emptyLabel={emptyLabel} />}
    </div>
  )
}

/**
 * 右侧共享槽位中的只读「工作区变更 / 会话交付」审阅面板。
 *
 * - 只读：不提供暂存/提交/丢弃，写操作保留在输入框的 Git 菜单内防止误触；
 * - 保活：通过 hidden 属性切换标签，展开状态与滚动位置不会在切去预览或侧边提问时丢失。
 */
export function WorkspaceDiffPane({
  viewportW,
  leftOccupied,
  headerLead,
  hidden = false,
  onClose
}: {
  viewportW: number
  leftOccupied: number
  headerLead?: React.ReactNode
  hidden?: boolean
  onClose: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const toast = useToast()
  const preview = usePreview()
  const { currentSessionId, currentBinding, sessionStates } = useChatState()
  const focusRoot = currentBinding.focusRoot ?? null
  const streaming = sessionStates[currentSessionId]?.streaming ?? false

  const [width, setWidth] = useState(() => loadLayout().previewWidth ?? PREVIEW_DEFAULT)
  const shownW = clampPreview(width, viewportW, leftOccupied)
  const widthRef = useRef(shownW)
  widthRef.current = shownW

  const [summary, setSummary] = useState<GitWorkspaceSummary | null>(null)
  const [deliverables, setDeliverables] = useState<SessionDeliverableItem[]>([])
  const [loadingList, setLoadingList] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [diffCache, setDiffCache] = useState<Record<string, GitDiffLine[]>>({})
  const [diffLoading, setDiffLoading] = useState<Record<string, boolean>>({})
  const reqSeq = useRef(0)

  const refresh = useCallback(async (): Promise<void> => {
    const seq = ++reqSeq.current
    setLoadingList(true)
    try {
      if (focusRoot) {
        const st = await window.deva.git.reviewSummary(focusRoot).catch(() => null)
        if (seq !== reqSeq.current) return
        if (st?.isRepo) {
          setSummary(st)
          setDeliverables([])
          setDiffCache({})
          setExpanded((prev) => {
            const valid = new Set(st.files.map((f) => f.rel))
            const next = new Set([...prev].filter((k) => valid.has(k)))
            const focused = preview.state.focusedChangeRel
            if (focused && valid.has(focused)) next.add(focused)
            else if (next.size === 0 && st.files.length === 1) next.add(st.files[0].rel)
            return next
          })
          return
        }
      }
      setSummary(null)
      setDiffCache({})
      const items = currentSessionId
        ? await window.deva.deliverables.listSession(currentSessionId).catch(() => [])
        : []
      if (seq !== reqSeq.current) return
      setDeliverables(items)
    } finally {
      if (seq === reqSeq.current) setLoadingList(false)
    }
  }, [currentSessionId, focusRoot, preview.state.focusedChangeRel])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // 回合刚结束时刷新一次（不订阅流式 token）。
  const wasStreaming = useRef(streaming)
  useEffect(() => {
    if (wasStreaming.current && !streaming) void refresh()
    wasStreaming.current = streaming
  }, [streaming, refresh])

  // Git 写操作成功后刷新。
  useEffect(() => {
    return onGitWorkspaceChanged((changedRoot) => {
      if (focusRoot && changedRoot === focusRoot) void refresh()
    })
  }, [focusRoot, refresh])

  const loadFileDiff = useCallback(
    async (file: GitReviewFile): Promise<void> => {
      if (!focusRoot) return
      setDiffLoading((prev) => ({ ...prev, [file.rel]: true }))
      try {
        const lines = await window.deva.git
          .reviewFileDiff(focusRoot, file.path, { untracked: file.untracked })
          .catch(() => [])
        setDiffCache((prev) => ({ ...prev, [file.rel]: lines }))
      } finally {
        setDiffLoading((prev) => ({ ...prev, [file.rel]: false }))
      }
    },
    [focusRoot]
  )

  // 自动展开的单个文件或聚焦文件同步懒加载 diff。
  useEffect(() => {
    if (!summary?.isRepo) return
    for (const file of summary.files) {
      if (expanded.has(file.rel) && !diffCache[file.rel] && !diffLoading[file.rel]) {
        void loadFileDiff(file)
      }
    }
  }, [diffCache, diffLoading, expanded, loadFileDiff, summary])

  const toggleFile = (file: GitReviewFile): void => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(file.rel)) next.delete(file.rel)
      else next.add(file.rel)
      return next
    })
  }

  const allExpanded =
    !!summary && summary.files.length > 0 && summary.files.every((f) => expanded.has(f.rel))

  const toggleAll = (): void => {
    if (!summary) return
    if (allExpanded) setExpanded(new Set())
    else setExpanded(new Set(summary.files.map((f) => f.rel)))
  }

  const isGitMode = !!summary?.isRepo
  const revealLabel = t(
    window.deva.platform === 'win32'
      ? 'chat.deliver.revealWin'
      : window.deva.platform === 'darwin'
        ? 'chat.deliver.revealMac'
        : 'chat.deliver.revealOther'
  )

  return (
    <aside
      className="cf-rightpane wdp"
      style={{ width: shownW }}
      hidden={hidden}
      aria-label={t(isGitMode ? 'cf.review.title' : 'cf.review.delivTitle')}
    >
      <ResizeHandle
        axis="x"
        invert
        value={shownW}
        title={t('cf.review.resize')}
        onChange={(v) => setWidth(clampPreview(v, viewportW, leftOccupied))}
        onCommit={() => saveLayout({ previewWidth: widthRef.current })}
        onReset={() => {
          setWidth(PREVIEW_DEFAULT)
          saveLayout({ previewWidth: undefined })
        }}
      />

      <div className="cf-rightpane__head">
        <div className="wdp__head-main">
          {headerLead ?? (
            <div className="cf-rightpane__title">
              {isGitMode ? <FileDiff size={14} /> : <Package size={14} />}
              <span>{t(isGitMode ? 'cf.review.title' : 'cf.review.delivTitle')}</span>
            </div>
          )}
        </div>
        <div className="wdp__head-actions">
          {isGitMode && summary.files.length > 1 && (
            <button
              type="button"
              className="wdp__action"
              title={t(allExpanded ? 'cf.review.collapseAll' : 'cf.review.expandAll')}
              aria-label={t(allExpanded ? 'cf.review.collapseAll' : 'cf.review.expandAll')}
              onClick={toggleAll}
            >
              {allExpanded ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
            </button>
          )}
          <button
            type="button"
            className="wdp__action"
            title={t('cf.review.refresh')}
            aria-label={t('cf.review.refresh')}
            onClick={() => void refresh()}
          >
            <RefreshCw size={13} className={loadingList ? 'spin' : undefined} />
          </button>
          <button
            type="button"
            className="wdp__action"
            title={t('cf.review.close')}
            aria-label={t('cf.review.close')}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {isGitMode ? (
        <>
          <div className="wdp__summary">
            <span className="wdp__summary-left">
              <span>{t('cf.review.fileCount').replace('{n}', String(summary.totalFiles))}</span>
              <span className="wdp__stat">
                <span className="wdp__stat-add">+{summary.totalAdditions}</span>
                <span className="wdp__stat-del">−{summary.totalDeletions}</span>
              </span>
            </span>
            {summary.branch && <span className="wdp__dir">{summary.branch}</span>}
          </div>
          <div className="wdp__note">{t('cf.review.readonlyNote')}</div>
          <div className="wdp__body">
            {summary.files.length === 0 ? (
              <div className="wdp__empty">{t('cf.review.emptyGit')}</div>
            ) : (
              summary.files.map((file) => (
                <FileDiffCard
                  key={file.rel}
                  file={file}
                  expanded={expanded.has(file.rel)}
                  lines={diffCache[file.rel]}
                  loading={!!diffLoading[file.rel]}
                  onToggle={() => toggleFile(file)}
                  emptyLabel={t('cf.review.noDiff')}
                />
              ))
            )}
          </div>
        </>
      ) : (
        <div className="wdp__body">
          {deliverables.length === 0 ? (
            <div className="wdp__empty">{t('cf.review.emptyDeliv')}</div>
          ) : (
            deliverables.map((item) => {
              const { info, toolUseId, index } = item
              const missing = info.size === null
              const pKind = !missing ? previewKindOfName(info.name) : null
              const dirText = info.home
                ? t('chat.deliver.roleHome').replace('{name}', info.home.role) +
                  (info.home.rel ? `/${info.home.rel}` : '')
                : info.dir
              return (
                <div key={`${toolUseId}:${index}`} className="wdp__deliv">
                  <span className="wdp__deliv-icon">
                    <File size={15} />
                  </span>
                  <div className="wdp__deliv-meta">
                    <div className="wdp__deliv-name" title={info.path}>
                      {info.name}
                    </div>
                    <div className="wdp__deliv-sub" title={info.path}>
                      {missing
                        ? t('chat.deliver.missing')
                        : [formatSize(info.size), dirText].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  {!missing && (
                    <div className="wdp__deliv-actions">
                      {pKind && (
                        <button
                          type="button"
                          className="wdp__action"
                          title={t('preview.expandRight')}
                          aria-label={t('preview.expandRight')}
                          onClick={() =>
                            preview.openPreview({
                              id: `deliv:${currentSessionId}:${toolUseId}:${index}`,
                              source: 'deliverable',
                              sessionId: currentSessionId,
                              toolUseId,
                              index,
                              kind: pKind,
                              title: info.name,
                              openable: info.openable
                            })
                          }
                        >
                          <Eye size={14} />
                        </button>
                      )}
                      {info.openable && (
                        <button
                          type="button"
                          className="wdp__action"
                          title={t('chat.deliver.open')}
                          aria-label={t('chat.deliver.open')}
                          onClick={() =>
                            void window.deva.deliverables
                              .open(currentSessionId, toolUseId, index)
                              .then((r) => {
                                if (!r.ok) toast.show({ variant: 'error', message: t('chat.deliver.openFailed') })
                              })
                          }
                        >
                          <ExternalLink size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="wdp__action"
                        title={revealLabel}
                        aria-label={revealLabel}
                        onClick={() =>
                          void window.deva.deliverables.reveal(currentSessionId, toolUseId, index)
                        }
                      >
                        <FolderOpen size={14} />
                      </button>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      )}
    </aside>
  )
}
