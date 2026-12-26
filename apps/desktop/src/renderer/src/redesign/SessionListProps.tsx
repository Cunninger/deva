import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlarmClock,
  Check,
  Clock,
  Folder,
  GitBranch,
  Globe,
  Inbox,
  LayoutGrid,
  ListTree,
  Plus,
  Rows3,
  Search,
  SlidersHorizontal,
  Sparkles,
  X
} from 'lucide-react'
import type { TaskRecord } from '../../../preload'
import type { Persona } from '../mock/extensions'
import { useI18n } from '../i18n/i18n'
import type { SessionLiveState, SessionMeta } from '../store/chat'
import { useDraftPreview } from './Composer'
import { loadLayout, saveLayout } from './resizable'
import { AvatarStack, basename, fill, useRelativeTime } from './shell-common'
import './devin-sidebar.css'

/**
 * 会话列表偏好（与 Settings › Appearance 双向实时同步，持久化在 config.layout）。
 */
export interface SessionViewPrefs {
  groupMode: 'workspace' | 'recent'
  compact: boolean
  revealChildren: boolean
}

const prefListeners = new Set<() => void>()

function readPrefsFromConfig(): SessionViewPrefs {
  const l = loadLayout()
  return {
    groupMode: l.sessionGroup === 'recent' ? 'recent' : 'workspace',
    compact: !!l.sessionCompact,
    revealChildren: l.sessionChildren !== false
  }
}

let cachedPrefs: SessionViewPrefs = readPrefsFromConfig()

function notifyPrefs(): void {
  for (const fn of prefListeners) fn()
}

export function setSessionViewPrefs(patch: Partial<SessionViewPrefs>): void {
  cachedPrefs = { ...cachedPrefs, ...patch }
  saveLayout({
    sessionGroup: cachedPrefs.groupMode,
    sessionCompact: cachedPrefs.compact || undefined,
    sessionChildren: cachedPrefs.revealChildren ? undefined : false
  })
  notifyPrefs()
}

export function resetSessionViewPrefs(): void {
  cachedPrefs = { groupMode: 'workspace', compact: false, revealChildren: true }
  saveLayout({
    sessionGroup: undefined,
    sessionCompact: undefined,
    sessionChildren: undefined
  })
  notifyPrefs()
}

export function useSessionViewPrefs(): SessionViewPrefs {
  const [prefs, setPrefs] = useState<SessionViewPrefs>(() => {
    cachedPrefs = readPrefsFromConfig()
    return cachedPrefs
  })
  useEffect(() => {
    const sync = (): void => setPrefs(cachedPrefs)
    prefListeners.add(sync)
    return () => {
      prefListeners.delete(sync)
    }
  }, [])
  return prefs
}

/** 分组与层级后的展示项。 */
export interface DisplaySessionItem {
  session: SessionMeta
  isChild: boolean
  hiddenBranchCount: number
}

export interface DisplaySessionSection {
  key: string
  kind: 'workspace' | 'recent'
  label: string
  items: DisplaySessionItem[]
}

function nestForkChildren(
  list: SessionMeta[],
  revealChildren: boolean,
  currentSessionId: string
): DisplaySessionItem[] {
  const byId = new Set(list.map((s) => s.id))
  const childrenByParent = new Map<string, SessionMeta[]>()
  const top: SessionMeta[] = []

  for (const s of list) {
    const pid = s.forkedFrom?.sessionId
    if (pid && byId.has(pid) && pid !== s.id) {
      const arr = childrenByParent.get(pid) ?? []
      arr.push(s)
      childrenByParent.set(pid, arr)
    } else {
      top.push(s)
    }
  }

  const out: DisplaySessionItem[] = []
  for (const parent of top) {
    const kids = childrenByParent.get(parent.id) ?? []
    if (!revealChildren) {
      const hidden = kids.filter((k) => k.id !== currentSessionId)
      out.push({ session: parent, isChild: false, hiddenBranchCount: hidden.length })
      for (const k of kids) {
        if (k.id === currentSessionId) {
          out.push({ session: k, isChild: true, hiddenBranchCount: 0 })
        }
      }
      continue
    }
    out.push({ session: parent, isChild: false, hiddenBranchCount: 0 })
    for (const k of kids) {
      out.push({ session: k, isChild: true, hiddenBranchCount: 0 })
    }
  }
  return out
}

export function buildSessionDisplaySections(
  ordered: SessionMeta[],
  prefs: SessionViewPrefs,
  currentSessionId: string,
  recentLabel: string
): DisplaySessionSection[] {
  if (prefs.groupMode === 'recent') {
    return [
      {
        key: '__all__',
        kind: 'recent',
        label: recentLabel,
        items: nestForkChildren(ordered, prefs.revealChildren, currentSessionId)
      }
    ]
  }

  const wsGroups = new Map<string, SessionMeta[]>()
  const unmounted: SessionMeta[] = []

  for (const s of ordered) {
    if (s.focusRoot) {
      const arr = wsGroups.get(s.focusRoot) ?? []
      arr.push(s)
      wsGroups.set(s.focusRoot, arr)
    } else {
      unmounted.push(s)
    }
  }

  const sections: DisplaySessionSection[] = []
  for (const [root, list] of wsGroups.entries()) {
    sections.push({
      key: `ws:${root}`,
      kind: 'workspace',
      label: basename(root),
      items: nestForkChildren(list, prefs.revealChildren, currentSessionId)
    })
  }
  if (unmounted.length > 0) {
    sections.push({
      key: '__recent__',
      kind: 'recent',
      label: recentLabel,
      items: nestForkChildren(unmounted, prefs.revealChildren, currentSessionId)
    })
  }
  return sections
}

/** Sessions 顶栏 + Properties 滑杆浮层。 */
export function SessionsHeader({
  attentionCount,
  attentionOnly,
  onToggleAttention,
  searchOpen,
  onToggleSearch,
  prefs,
  defaultPersonaName,
  onQuickNew,
  menuSlot
}: {
  attentionCount: number
  attentionOnly: boolean
  onToggleAttention: () => void
  searchOpen: boolean
  onToggleSearch: () => void
  prefs: SessionViewPrefs
  defaultPersonaName: string
  onQuickNew: () => void
  menuSlot: React.ReactNode
}): React.JSX.Element {
  const { t } = useI18n()
  const [propsOpen, setPropsOpen] = useState(false)
  const popRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!propsOpen) return
    const onDoc = (e: MouseEvent): void => {
      const target = e.target as Node
      if (popRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setPropsOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setPropsOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      window.removeEventListener('keydown', onKey)
    }
  }, [propsOpen])

  return (
    <>
      <div className="cf-shead">
        <h2 className="cf-shead__title">{t('cf.sessionsTitle')}</h2>
        <div className="cf-shead__tools">
          <button
            type="button"
            className={`cf-shead__btn${attentionOnly ? ' is-active' : ''}`}
            title={t('cf.attentionFilter')}
            aria-label={t('cf.attentionFilter')}
            aria-pressed={attentionOnly}
            onClick={onToggleAttention}
          >
            <Inbox size={14} />
            {attentionCount > 0 && <span className="cf-shead__dot" aria-hidden="true" />}
          </button>
          <button
            type="button"
            className={`cf-shead__btn${searchOpen ? ' is-active' : ''}`}
            title={t('cf.search')}
            aria-label={t('cf.search')}
            aria-pressed={searchOpen}
            onClick={onToggleSearch}
          >
            <Search size={14} />
          </button>
          <button
            ref={triggerRef}
            type="button"
            className={`cf-shead__btn${propsOpen ? ' is-active' : ''}`}
            title={t('cf.props.title')}
            aria-label={t('cf.props.title')}
            aria-expanded={propsOpen}
            onClick={() => setPropsOpen((v) => !v)}
          >
            <SlidersHorizontal size={14} />
          </button>
        </div>

        {propsOpen && (
          <div ref={popRef} className="cf-props" role="dialog" aria-label={t('cf.props.title')}>
            <div className="cf-props__head">
              <span>{t('cf.props.title')}</span>
              <button type="button" className="cf-props__reset" onClick={resetSessionViewPrefs}>
                {t('cf.props.reset')}
              </button>
            </div>
            <button
              type="button"
              className="cf-props__row is-accent"
              onClick={() =>
                setSessionViewPrefs({
                  groupMode: prefs.groupMode === 'workspace' ? 'recent' : 'workspace'
                })
              }
            >
              <span className="cf-props__label">
                <LayoutGrid size={13.5} />
                <span>{t('cf.props.group')}</span>
              </span>
              <span className="cf-props__val">
                {t(prefs.groupMode === 'workspace' ? 'cf.props.groupWorkspace' : 'cf.props.groupRecent')}
              </span>
            </button>
            <button
              type="button"
              className="cf-props__row"
              onClick={() => setSessionViewPrefs({ compact: !prefs.compact })}
            >
              <span className="cf-props__label">
                <Rows3 size={13.5} />
                <span>{t('cf.props.compact')}</span>
              </span>
              <span className="cf-props__val">{prefs.compact ? '✓' : ''}</span>
            </button>
            <button
              type="button"
              className="cf-props__row"
              onClick={() => setSessionViewPrefs({ revealChildren: !prefs.revealChildren })}
            >
              <span className="cf-props__label">
                <ListTree size={13.5} />
                <span>{t('cf.props.revealChildren')}</span>
              </span>
              <span className="cf-props__val">{prefs.revealChildren ? '✓' : ''}</span>
            </button>
          </div>
        )}
      </div>

      <div className="cf-newrow">
        <button type="button" className="cf-newrow__main" onClick={onQuickNew}>
          <Plus size={14} />
          <span>{t('cf.newChat')}</span>
          {defaultPersonaName && <span className="cf-newrow__scope">{defaultPersonaName}</span>}
        </button>
        <div className="cf-newrow__menu">{menuSlot}</div>
      </div>
    </>
  )
}

/** 低噪音 Devin 会话行：单人用 7px 状态点，多人保留紧凑 22px 群组头像，待处理第二行用橙色写出可行动原因。 */
export function DevinThreadRow({
  session,
  owner,
  memberFaces,
  state,
  browserPages,
  tasks,
  active,
  isChild,
  compact,
  hiddenBranchCount,
  titleGenerating,
  titleJustUpdated,
  picked,
  onClick,
  onContext
}: {
  session: SessionMeta
  owner?: Persona
  memberFaces: Persona[]
  state?: SessionLiveState
  browserPages: number
  tasks: TaskRecord[]
  active: boolean
  isChild: boolean
  compact: boolean
  hiddenBranchCount: number
  titleGenerating?: boolean
  titleJustUpdated?: boolean
  picked?: boolean
  onClick: () => void
  onContext: (e: React.MouseEvent) => void
}): React.JSX.Element {
  const { t } = useI18n()
  const rel = useRelativeTime()
  const draft = useDraftPreview(session.id)
  const isTask = session.id.startsWith('task-')
  const hasAttention = !session.archived && !!state?.attention
  const isStreaming = !!state?.streaming
  const hasUnread = !active && !session.archived && !!state?.unread

  const dotCls = hasAttention
    ? 'is-attention'
    : isStreaming
      ? 'is-streaming'
      : hasUnread
        ? 'is-unread'
        : ''

  const subInfo = useMemo(() => {
    if (draft && !active) return { text: `${t('cf.draftTag')} ${draft}`, cls: 'is-attention' }
    if (hasAttention) return { text: t('cf.statusWaitingConfirm'), cls: 'is-attention' }
    if (isStreaming) return { text: t('cf.statusRunning'), cls: 'is-streaming' }
    return { text: rel(session.updatedAt), cls: '' }
  }, [active, draft, hasAttention, isStreaming, rel, session.updatedAt, t])

  const faces = memberFaces.length > 0 ? (owner ? [owner, ...memberFaces] : memberFaces) : []

  return (
    <button
      type="button"
      className={`cf-dvrow${isChild ? ' is-child' : ''}${compact ? ' is-compact' : ''}${
        picked === undefined ? (active ? ' is-active' : '') : picked ? ' is-picked' : ''
      }`}
      role={picked === undefined ? undefined : 'checkbox'}
      aria-checked={picked}
      onClick={onClick}
      onContextMenu={onContext}
      title={session.focusRoot || session.title}
    >
      <span className={`cf-dvrow__lead${faces.length > 0 && picked === undefined ? ' is-multi' : ''}`}>
        {picked !== undefined ? (
          <span className="cf-dvrow__pick" aria-hidden="true">
            {picked && <Check size={10} strokeWidth={3} />}
          </span>
        ) : faces.length > 0 ? (
          <AvatarStack personas={faces.slice(0, 3)} size={18} plain />
        ) : (
          <span className={`cf-dvrow__dot ${dotCls}`} aria-hidden="true" />
        )}
      </span>

      <span className="cf-dvrow__main">
        <span className="cf-dvrow__top">
          {titleGenerating ? (
            <span className="cf-dvrow__title cf-thread__title is-generating" title={t('cf.generatingTitle')}>
              <Sparkles className="cf-thread__title-spark" size={11} aria-hidden="true" />
              <span className="cf-thread__title-text">{session.title || t('cf.generatingTitle')}</span>
            </span>
          ) : (
            <span className={`cf-dvrow__title${titleJustUpdated ? ' cf-thread__title is-updated' : ''}`}>
              {isChild ? `↳ ${session.title || t('chat.untitled')}` : session.title || t('chat.untitled')}
            </span>
          )}
          {hiddenBranchCount > 0 && (
            <span className="cf-dvrow__branchcnt" title={fill(t('cf.props.hiddenBranches'), { n: String(hiddenBranchCount) })}>
              +{hiddenBranchCount}
            </span>
          )}
        </span>

        {!compact && (
          <span className="cf-dvrow__sub">
            <span className={`cf-dvrow__subtext ${subInfo.cls}`}>{subInfo.text}</span>
            {(session.forkedFrom || isTask || tasks.length > 0 || browserPages > 0) && (
              <span className="cf-dvrow__badges">
                {session.forkedFrom && <GitBranch size={11} />}
                {(isTask || tasks.length > 0) && <AlarmClock size={11} />}
                {browserPages > 0 && <Globe size={11} />}
              </span>
            )}
          </span>
        )}
      </span>
    </button>
  )
}

export function SessionSectionHeader({ section }: { section: DisplaySessionSection }): React.JSX.Element {
  return (
    <div className="cf-sgroup__head">
      {section.kind === 'workspace' ? <Folder size={12} /> : <Clock size={12} />}
      <span className="cf-sgroup__name">{section.label}</span>
    </div>
  )
}

export function SessionSearchCloseRow({
  value,
  onChange,
  onClose
}: {
  value: string
  onChange: (v: string) => void
  onClose: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <div className="cf-ssearch">
      <div className="cf-search">
        <Search className="cf-search__icon" size={14} />
        <input
          className="cf-search__input"
          type="text"
          value={value}
          autoFocus
          onChange={(e) => onChange(e.target.value)}
          placeholder={t('cf.searchChats')}
          aria-label={t('cf.search')}
        />
        <button
          type="button"
          className="cf-search__clear"
          title={t('common.close')}
          aria-label={t('common.close')}
          onClick={onClose}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  )
}
