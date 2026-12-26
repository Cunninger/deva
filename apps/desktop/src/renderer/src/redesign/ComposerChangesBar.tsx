import { useCallback, useEffect, useRef, useState } from 'react'
import { Package, PenLine, X } from 'lucide-react'
import type { GitWorkspaceSummary, SessionDeliverableItem } from '../../../preload'
import { previewKindOfName } from '../../../shared/preview'
import { usePreviewOptional } from '../features/preview/PreviewContext'
import { useI18n } from '../i18n/i18n'
import { onGitWorkspaceChanged } from './git-events'

/**
 * 双层输入框上沿的变更/交付摘要条。
 *
 * 优先级：
 * 1. 已挂载 Git 仓库且存在未提交改动 → 显示「工作区 · N 个文件 +X −Y」
 * 2. 否则若本会话存在 present_files 交付文件 → 显示「已交付 · N 个文件」+ 可选「快速预览」
 * 3. 均无内容 → 隐藏，保持单层清爽输入卡
 *
 * 关闭按钮仅隐藏当前快照签名；一旦文件数/增删行数/交付列表发生变化会自动重新浮现。
 */

export interface ComposerChangesSummary {
  mode: 'git' | 'deliverables' | 'none'
  gitSummary: GitWorkspaceSummary | null
  deliverables: SessionDeliverableItem[]
  visible: boolean
  dismiss: () => void
}

function buildSignature(
  gitSummary: GitWorkspaceSummary | null,
  deliverables: SessionDeliverableItem[]
): string {
  if (gitSummary?.isRepo && gitSummary.totalFiles > 0) {
    return `git:${gitSummary.root}:${gitSummary.totalFiles}:${gitSummary.totalAdditions}:${gitSummary.totalDeletions}`
  }
  if (deliverables.length > 0) {
    const tail = deliverables[deliverables.length - 1]
    return `deliv:${deliverables.length}:${tail.toolUseId}:${tail.index}`
  }
  return ''
}

export function useComposerChangesSummary(
  sessionId: string,
  focusRoot: string | null | undefined,
  streaming: boolean
): ComposerChangesSummary {
  const [gitSummary, setGitSummary] = useState<GitWorkspaceSummary | null>(null)
  const [deliverables, setDeliverables] = useState<SessionDeliverableItem[]>([])
  const [dismissedSig, setDismissedSig] = useState<Record<string, string>>({})
  const reqSeq = useRef(0)

  const refresh = useCallback(async (): Promise<void> => {
    const seq = ++reqSeq.current
    let nextGit: GitWorkspaceSummary | null = null
    if (focusRoot) {
      const st = await window.deva.git.reviewSummary(focusRoot).catch(() => null)
      if (seq !== reqSeq.current) return
      if (st?.isRepo) nextGit = st
    }
    setGitSummary(nextGit)
    if (nextGit && nextGit.totalFiles > 0) {
      setDeliverables([])
      return
    }
    const items = sessionId
      ? await window.deva.deliverables.listSession(sessionId).catch(() => [])
      : []
    if (seq !== reqSeq.current) return
    setDeliverables(items)
  }, [focusRoot, sessionId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // 一轮结束（streaming true → false）后刷新，不订阅流式 token。
  const wasStreaming = useRef(streaming)
  useEffect(() => {
    if (wasStreaming.current && !streaming) void refresh()
    wasStreaming.current = streaming
  }, [streaming, refresh])

  useEffect(() => {
    return onGitWorkspaceChanged((changedRoot) => {
      if (focusRoot && changedRoot === focusRoot) void refresh()
    })
  }, [focusRoot, refresh])

  const mode: ComposerChangesSummary['mode'] =
    gitSummary?.isRepo && gitSummary.totalFiles > 0
      ? 'git'
      : deliverables.length > 0
        ? 'deliverables'
        : 'none'

  const sig = buildSignature(gitSummary, deliverables)
  const dismissed = !!sig && dismissedSig[sessionId] === sig
  const visible = mode !== 'none' && !dismissed

  const dismiss = useCallback(() => {
    if (!sessionId || !sig) return
    setDismissedSig((prev) => ({ ...prev, [sessionId]: sig }))
  }, [sessionId, sig])

  return { mode, gitSummary, deliverables, visible, dismiss }
}

export function ComposerChangesBar({
  summary,
  sessionId
}: {
  summary: ComposerChangesSummary
  sessionId: string
}): React.JSX.Element | null {
  const { t } = useI18n()
  const preview = usePreviewOptional()
  if (!summary.visible || !preview) return null

  const reviewOpen = preview.state.changesOpen && preview.state.activeTab === 'changes'

  if (summary.mode === 'git' && summary.gitSummary) {
    const g = summary.gitSummary
    return (
      <div className="cf-dvtray">
        <div className="cf-dvtray__left">
          <PenLine size={13} className="cf-dvtray__icon" />
          <button
            type="button"
            className="cf-dvtray__label"
            onClick={preview.toggleChanges}
            title={t('cf.review.readonlyNote')}
          >
            {t('cf.review.workspaceCount').replace('{n}', String(g.totalFiles))}
          </button>
          <span className="cf-dvtray__stat">
            {g.totalAdditions > 0 && <span className="is-add">+{g.totalAdditions}</span>}
            {g.totalDeletions > 0 && <span className="is-del">−{g.totalDeletions}</span>}
          </span>
        </div>
        <div className="cf-dvtray__right">
          <button
            type="button"
            className="cf-dvtray__link"
            onClick={preview.toggleChanges}
          >
            {t(reviewOpen ? 'cf.review.hideChanges' : 'cf.review.viewChanges')}
          </button>
          <button
            type="button"
            className="cf-dvtray__x"
            title={t('cf.review.dismissBar')}
            aria-label={t('cf.review.dismissBar')}
            onClick={summary.dismiss}
          >
            <X size={13} />
          </button>
        </div>
      </div>
    )
  }

  if (summary.mode === 'deliverables') {
    const list = summary.deliverables
    const previewable = [...list]
      .reverse()
      .find((item) => item.info.size !== null && previewKindOfName(item.info.name) !== null)
    const pKind = previewable ? previewKindOfName(previewable.info.name) : null
    return (
      <div className="cf-dvtray">
        <div className="cf-dvtray__left">
          <Package size={13} className="cf-dvtray__icon" />
          <button type="button" className="cf-dvtray__label" onClick={preview.toggleChanges}>
            {t('cf.review.delivCount').replace('{n}', String(list.length))}
          </button>
          {list[0] && <span className="cf-dvtray__hint">{list[0].info.name}</span>}
        </div>
        <div className="cf-dvtray__right">
          {previewable && pKind && (
            <button
              type="button"
              className="cf-dvtray__ghost"
              onClick={() =>
                preview.openPreview({
                  id: `deliv:${sessionId}:${previewable.toolUseId}:${previewable.index}`,
                  source: 'deliverable',
                  sessionId,
                  toolUseId: previewable.toolUseId,
                  index: previewable.index,
                  kind: pKind,
                  title: previewable.info.name,
                  openable: previewable.info.openable
                })
              }
            >
              {t('cf.review.quickPreview')}
            </button>
          )}
          <button type="button" className="cf-dvtray__link" onClick={preview.toggleChanges}>
            {t(reviewOpen ? 'cf.review.hideDeliv' : 'cf.review.viewDeliv')}
          </button>
          <button
            type="button"
            className="cf-dvtray__x"
            title={t('cf.review.dismissBar')}
            aria-label={t('cf.review.dismissBar')}
            onClick={summary.dismiss}
          >
            <X size={13} />
          </button>
        </div>
      </div>
    )
  }

  return null
}
