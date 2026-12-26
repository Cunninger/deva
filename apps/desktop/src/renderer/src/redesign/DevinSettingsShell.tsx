import { useEffect, useState } from 'react'
import { Bell, Brain, Cog, Globe, Info, Puzzle, Search, Wifi, X } from 'lucide-react'
import { useI18n } from '../i18n/i18n'
import { useTheme } from '../theme/ThemeContext'
import { readChatFontSize, saveChatFontSize, type ChatFontSize } from '../theme/chatFontSize'
import { readChatWidth, saveChatWidth, type ChatWidth } from '../theme/chatWidth'
import { setDefaultPermMode, useDefaultPermMode } from '../store/perm-default'
import type { PermMode } from '../../../shared/chat-protocol'
import { setSessionViewPrefs, useSessionViewPrefs } from './SessionListProps'
import { Segmented, Toggle } from './shell-common'
import './devin-settings.css'

export type DevinSettingsSection =
  | 'general'
  | 'notifications'
  | 'search'
  | 'models'
  | 'extensions'
  | 'network'
  | 'about'

/** 岛内全幅分组卡片式设置外壳（对齐 Devin Desktop Preferences）。 */
export function DevinSettingsShell({
  section,
  onSection,
  onClose,
  children
}: {
  section: DevinSettingsSection
  onSection: (s: DevinSettingsSection) => void
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const { t } = useI18n()
  const [query, setQuery] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const groups: Array<{
    title: string
    items: Array<{ id: DevinSettingsSection; icon: React.ReactNode; label: string }>
  }> = [
    {
      title: t('settings.groupPersonal'),
      items: [
        { id: 'general', icon: <Cog size={14} />, label: t('settings.general') },
        { id: 'notifications', icon: <Bell size={14} />, label: t('settings.notificationsNav') },
        { id: 'search', icon: <Globe size={14} />, label: t('settings.searchNav') }
      ]
    },
    {
      title: t('settings.groupWorkspace'),
      items: [
        { id: 'models', icon: <Brain size={14} />, label: t('settings.models') },
        { id: 'extensions', icon: <Puzzle size={14} />, label: t('activity.extensions') },
        { id: 'network', icon: <Wifi size={14} />, label: t('settings.networkDataNav') },
        { id: 'about', icon: <Info size={14} />, label: t('settings.about') }
      ]
    }
  ]

  const q = query.trim().toLowerCase()
  const activeLabel =
    groups.flatMap((g) => g.items).find((x) => x.id === section)?.label ?? t('settings.general')

  return (
    <div className="dv-settings" role="region" aria-label={t('cf.settings')}>
      <aside className="dv-settings__nav">
        <div className="dv-settings__navhead">{t('cf.settings')}</div>
        <div className="dv-settings__search">
          <Search size={13} className="dv-settings__searchicon" />
          <input
            type="text"
            className="dv-settings__searchinput"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('settings.searchPlaceholder')}
          />
        </div>
        <div className="dv-settings__groups">
          {groups.map((g) => {
            const items = g.items.filter((it) => !q || it.label.toLowerCase().includes(q))
            if (items.length === 0) return null
            return (
              <div key={g.title}>
                <div className="dv-settings__grouptitle">{g.title}</div>
                {items.map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    className={`dv-settings__navitem${section === it.id ? ' is-active' : ''}`}
                    onClick={() => onSection(it.id)}
                  >
                    {it.icon}
                    <span>{it.label}</span>
                  </button>
                ))}
              </div>
            )
          })}
        </div>
      </aside>

      <div className="dv-settings__main">
        <div className="dv-settings__top">
          <div className="dv-settings__crumb">
            <span>{t('cf.settings')}</span>
            <span>/</span>
            <strong>{activeLabel}</strong>
          </div>
          <button
            type="button"
            className="dv-settings__close"
            title={t('settings.backToChat')}
            aria-label={t('settings.backToChat')}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        <div className="dv-settings__scroll">
          <div className="dv-settings__inner">{children}</div>
        </div>
      </div>
    </div>
  )
}

/** 分组卡片式通用与外观设置体。 */
export function DevinGeneralSettings(): React.JSX.Element {
  const { t, locale, setLocale } = useI18n()
  const { mode, setMode } = useTheme()
  const defaultPerm = useDefaultPermMode()
  const listPrefs = useSessionViewPrefs()
  const isWin = window.deva?.platform === 'win32'

  const [closeToTray, setCloseToTray] = useState<boolean>(() => {
    const v = window.deva?.config?.getSync?.().closeToTray
    return typeof v === 'boolean' ? v : true
  })
  const [chatFontSize, setChatFontSize] = useState<ChatFontSize>(readChatFontSize)
  const [chatWidth, setChatWidth] = useState<ChatWidth>(readChatWidth)

  return (
    <>
      <h2 className="dv-settings__heading">{t('settings.general')}</h2>
      <p className="dv-settings__sub">{t('settings.generalSub')}</p>

      <section className="dv-settings__sec">
        <h3 className="dv-settings__sectitle">{t('settings.appearanceTitle')}</h3>
        <div className="dv-settings__card">
          <div className="cf-set">
            <div className="cf-set__row">
              <div className="cf-set__label">{t('settings.theme')}</div>
              <Segmented
                value={mode}
                onChange={(v) => setMode(v as 'light' | 'dark' | 'system')}
                options={[
                  { v: 'system', label: t('settings.themeSystem') },
                  { v: 'light', label: t('settings.themeLight') },
                  { v: 'dark', label: t('settings.themeDark') }
                ]}
              />
            </div>
            <div className="cf-set__row">
              <div className="cf-set__label">{t('settings.chatWidth')}</div>
              <Segmented
                value={chatWidth}
                onChange={(v) => {
                  const next = v as ChatWidth
                  setChatWidth(next)
                  saveChatWidth(next)
                }}
                options={[
                  { v: 'default', label: t('settings.chatWidthDefault') },
                  { v: 'wide', label: t('settings.chatWidthWide') }
                ]}
              />
            </div>
            <div className="cf-set__row">
              <div className="cf-set__label">{t('settings.chatFontSize')}</div>
              <Segmented
                value={chatFontSize}
                onChange={(v) => {
                  const next = v as ChatFontSize
                  setChatFontSize(next)
                  saveChatFontSize(next)
                }}
                options={[
                  { v: 'sm', label: t('settings.chatFontSm') },
                  { v: 'md', label: t('settings.chatFontMd') },
                  { v: 'lg', label: t('settings.chatFontLg') },
                  { v: 'xl', label: t('settings.chatFontXl') }
                ]}
              />
            </div>
            <div className="cf-set__row">
              <div className="cf-set__label">{t('settings.sessionGroupDefault')}</div>
              <Segmented
                value={listPrefs.groupMode}
                onChange={(v) => setSessionViewPrefs({ groupMode: v as 'workspace' | 'recent' })}
                options={[
                  { v: 'workspace', label: t('cf.props.groupWorkspace') },
                  { v: 'recent', label: t('cf.props.groupRecent') }
                ]}
              />
            </div>
          </div>
        </div>
      </section>

      <section className="dv-settings__sec">
        <h3 className="dv-settings__sectitle">{t('settings.behaviorTitle')}</h3>
        <div className="dv-settings__card">
          <div className="cf-set">
            <div className="cf-set__row">
              <div className="cf-set__label">{t('settings.language')}</div>
              <Segmented
                value={locale}
                onChange={(v) => setLocale(v as 'zh-CN' | 'en')}
                options={[
                  { v: 'zh-CN', label: '简体中文' },
                  { v: 'en', label: 'English' }
                ]}
              />
            </div>
            <div className="cf-set__row">
              <div className="cf-set__label">{t('settings.defaultPermMode')}</div>
              <Segmented
                value={defaultPerm}
                onChange={(v) => setDefaultPermMode(v as PermMode)}
                options={[
                  { v: 'ask', label: t('chat.perm.modes.ask') },
                  { v: 'acceptEdits', label: t('chat.perm.modes.acceptEdits') },
                  { v: 'auto', label: t('chat.perm.modes.auto') }
                ]}
              />
            </div>
            {isWin && (
              <div className="cf-set__row">
                <div className="cf-set__label">{t('settings.closeToTray')}</div>
                <Toggle
                  on={closeToTray}
                  onChange={() => {
                    const next = !closeToTray
                    setCloseToTray(next)
                    void window.deva?.config?.set({ closeToTray: next })
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </section>
    </>
  )
}
