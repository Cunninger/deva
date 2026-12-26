import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Keyboard,
  Maximize2,
  PanelLeft,
  Search,
  Settings,
  SquarePen,
  SunMoon
} from 'lucide-react'
import type { Persona } from '../mock/extensions'
import type { SessionMeta } from '../store/chat'
import { useI18n } from '../i18n/i18n'
import { useTheme } from '../theme/ThemeContext'
import { readChatWidth, saveChatWidth } from '../theme/chatWidth'
import { Avatar, basename, IS_MAC, useRelativeTime } from './shell-common'
import './command-palette.css'

export interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  sessions: SessionMeta[]
  personas: Persona[]
  currentSessionId: string
  boundTaskSessions: ReadonlySet<string>
  onNewChat: () => void
  onStartPersona: (personaId: string) => void
  onSelectSession: (sessionId: string) => void
  onToggleSidebar: () => void
  onOpenSettings: (section?: 'general' | 'shortcuts') => void
  onSearchSessions: () => void
}

type PaletteSection = 'actions' | 'personas' | 'sessions'

interface PaletteItem {
  id: string
  section: PaletteSection
  title: string
  subtitle?: string
  workspace?: string
  time?: string
  badge?: string
  shortcut?: string[]
  icon?: React.ReactNode
  persona?: Persona
  keywords?: string
  onRun: () => void
}

/** 轻量模糊/子串匹配打分：前缀 > 子串 > 有序子序列；不匹配返回 -1。 */
function matchScore(query: string, ...fields: Array<string | undefined>): number {
  const q = query.trim().toLowerCase()
  if (!q) return 0
  let best = -1
  for (const raw of fields) {
    if (!raw) continue
    const text = raw.toLowerCase()
    const idx = text.indexOf(q)
    if (idx === 0) {
      best = Math.max(best, 100 - Math.min(text.length - q.length, 40))
      continue
    }
    if (idx > 0) {
      best = Math.max(best, 70 - Math.min(idx, 30))
      continue
    }
    // 有序子序列模糊匹配
    let qi = 0
    let gaps = 0
    let last = -1
    for (let ti = 0; ti < text.length && qi < q.length; ti++) {
      if (text[ti] === q[qi]) {
        if (last >= 0 && ti - last > 1) gaps += ti - last - 1
        last = ti
        qi++
      }
    }
    if (qi === q.length) {
      best = Math.max(best, Math.max(10, 40 - gaps))
    }
  }
  return best
}

const MOD = IS_MAC ? '⌘' : 'Ctrl'

export function CommandPalette({
  open,
  onClose,
  sessions,
  personas,
  currentSessionId,
  boundTaskSessions,
  onNewChat,
  onStartPersona,
  onSelectSession,
  onToggleSidebar,
  onOpenSettings,
  onSearchSessions
}: CommandPaletteProps): React.JSX.Element | null {
  const { t } = useI18n()
  const { resolved, setMode } = useTheme()
  const relTime = useRelativeTime()

  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  // 打开时清空查询并聚焦输入框；Esc 直接关闭且阻断冒泡。
  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    const raf = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(raf)
  }, [open])

  const allItems = useMemo<PaletteItem[]>(() => {
    const actions: PaletteItem[] = [
      {
        id: 'act:new-chat',
        section: 'actions',
        title: t('palette.actions.newChat'),
        shortcut: [MOD, 'N'],
        icon: <SquarePen size={15} />,
        keywords: 'new chat create conversation 新建 对话',
        onRun: onNewChat
      },
      {
        id: 'act:toggle-sidebar',
        section: 'actions',
        title: t('palette.actions.toggleSidebar'),
        shortcut: [MOD, 'B'],
        icon: <PanelLeft size={15} />,
        keywords: 'sidebar collapse expand 侧栏 收起 展开',
        onRun: onToggleSidebar
      },
      {
        id: 'act:search-sessions',
        section: 'actions',
        title: t('palette.actions.searchSessions'),
        icon: <Search size={15} />,
        keywords: 'search filter sessions find 搜索 会话',
        onRun: onSearchSessions
      },
      {
        id: 'act:open-settings',
        section: 'actions',
        title: t('palette.actions.openSettings'),
        shortcut: [MOD, ','],
        icon: <Settings size={15} />,
        keywords: 'settings preferences config 设置 偏好',
        onRun: () => onOpenSettings('general')
      },
      {
        id: 'act:open-shortcuts',
        section: 'actions',
        title: t('palette.actions.openShortcuts'),
        icon: <Keyboard size={15} />,
        keywords: 'shortcuts keymap hotkeys send key 快捷键 发送',
        onRun: () => onOpenSettings('shortcuts')
      },
      {
        id: 'act:toggle-theme',
        section: 'actions',
        title: t('palette.actions.toggleTheme'),
        subtitle: resolved === 'dark' ? t('settings.themeLight') : t('settings.themeDark'),
        icon: <SunMoon size={15} />,
        keywords: 'theme dark light appearance 主题 浅色 深色',
        onRun: () => setMode(resolved === 'dark' ? 'light' : 'dark')
      },
      {
        id: 'act:toggle-width',
        section: 'actions',
        title: t('palette.actions.toggleWidth'),
        icon: <Maximize2 size={15} />,
        keywords: 'width wide reading layout 宽度 宽屏 阅读',
        onRun: () => saveChatWidth(readChatWidth() === 'wide' ? 'default' : 'wide')
      }
    ]

    const personaMap = new Map(personas.map((p) => [p.id, p]))
    const personaItems: PaletteItem[] = personas
      .filter((p) => p.enabled)
      .map((p) => ({
        id: `persona:${p.id}`,
        section: 'personas',
        title: p.name,
        subtitle: p.desc || undefined,
        persona: p,
        keywords: `persona role start ${p.id} 角色`,
        onRun: () => onStartPersona(p.id)
      }))

    const visibleSessions = sessions
      .filter((s) => !s.archived && !s.parentId && !boundTaskSessions.has(s.id))
      .sort((a, b) => b.updatedAt - a.updatedAt)

    const sessionItems: PaletteItem[] = visibleSessions.map((s) => {
      const persona = s.personaId ? personaMap.get(s.personaId) : undefined
      const ws = s.focusRoot ? basename(s.focusRoot) : undefined
      return {
        id: `session:${s.id}`,
        section: 'sessions',
        title: s.title || t('chat.untitled'),
        workspace: ws,
        time: relTime(s.updatedAt),
        badge: s.id === currentSessionId ? t('palette.current') : undefined,
        persona,
        keywords: [s.focusRoot, persona?.name].filter(Boolean).join(' '),
        onRun: () => onSelectSession(s.id)
      }
    })

    return [...actions, ...personaItems, ...sessionItems]
  }, [
    boundTaskSessions,
    currentSessionId,
    onNewChat,
    onOpenSettings,
    onSearchSessions,
    onSelectSession,
    onStartPersona,
    onToggleSidebar,
    personas,
    relTime,
    resolved,
    sessions,
    setMode,
    t
  ])

  const grouped = useMemo(() => {
    const q = query.trim()
    const filterSection = (sec: PaletteSection, emptyLimit: number): PaletteItem[] => {
      const list = allItems.filter((it) => it.section === sec)
      if (!q) return list.slice(0, emptyLimit)
      return list
        .map((item) => ({
          item,
          score: matchScore(q, item.title, item.subtitle, item.workspace, item.keywords)
        }))
        .filter((x) => x.score >= 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 20)
        .map((x) => x.item)
    }
    const sections: Array<{ key: PaletteSection; label: string; items: PaletteItem[] }> = [
      { key: 'actions', label: t('palette.sectionActions'), items: filterSection('actions', 10) },
      { key: 'personas', label: t('palette.sectionPersonas'), items: filterSection('personas', 6) },
      { key: 'sessions', label: t('palette.sectionSessions'), items: filterSection('sessions', 8) }
    ]
    return sections.filter((s) => s.items.length > 0)
  }, [allItems, query, t])

  const flatItems = useMemo(() => grouped.flatMap((s) => s.items), [grouped])

  // 搜索词变化或列表缩短时夹紧高亮索引。
  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  const safeActive = flatItems.length > 0 ? Math.min(activeIndex, flatItems.length - 1) : 0

  useEffect(() => {
    if (!open || flatItems.length === 0) return
    itemRefs.current[safeActive]?.scrollIntoView({ block: 'nearest' })
  }, [open, safeActive, flatItems.length])

  const runItem = (item: PaletteItem): void => {
    onClose()
    item.onRun()
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (flatItems.length > 0) setActiveIndex((i) => (i + 1) % flatItems.length)
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (flatItems.length > 0) setActiveIndex((i) => (i - 1 + flatItems.length) % flatItems.length)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const item = flatItems[safeActive]
      if (item) runItem(item)
    }
  }

  if (!open) return null

  let cursor = 0
  return (
    <div
      className="cp-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="cp-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('palette.placeholder')}
        onKeyDown={onKeyDown}
      >
        <div className="cp-search">
          <Search size={16} className="cp-search__icon" />
          <input
            ref={inputRef}
            type="text"
            className="cp-search__input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('palette.placeholder')}
          />
          <kbd className="cp-kbd">Esc</kbd>
        </div>

        <div className="cp-list" role="listbox">
          {flatItems.length === 0 ? (
            <div className="cp-empty">{t('palette.empty')}</div>
          ) : (
            grouped.map((sec) => (
              <div key={sec.key} className="cp-section" role="group" aria-label={sec.label}>
                <div className="cp-section__title">{sec.label}</div>
                {sec.items.map((item) => {
                  const idx = cursor++
                  const active = idx === safeActive
                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        itemRefs.current[idx] = el
                      }}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`cp-item${active ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => runItem(item)}
                    >
                      <span className="cp-item__lead">
                        {item.persona ? <Avatar persona={item.persona} size={20} /> : item.icon}
                      </span>
                      <span className="cp-item__main">
                        <span className="cp-item__title">{item.title}</span>
                        {item.subtitle && <span className="cp-item__sub">{item.subtitle}</span>}
                        {item.badge && <span className="cp-item__badge">{item.badge}</span>}
                      </span>
                      <span className="cp-item__meta">
                        {item.workspace && <span className="cp-item__ws">{item.workspace}</span>}
                        {item.time && <span>{item.time}</span>}
                        {item.shortcut?.map((k) => (
                          <kbd key={k} className="cp-kbd">
                            {k}
                          </kbd>
                        ))}
                      </span>
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>

        <div className="cp-foot">
          <span className="cp-foot__hint">
            <kbd className="cp-kbd">↑↓</kbd>
            {t('palette.hints.navigate')}
          </span>
          <span className="cp-foot__hint">
            <kbd className="cp-kbd">↵</kbd>
            {t('palette.hints.select')}
          </span>
          <span className="cp-foot__hint">
            <kbd className="cp-kbd">Esc</kbd>
            {t('palette.hints.close')}
          </span>
        </div>
      </div>
    </div>
  )
}
