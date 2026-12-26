import { AlarmClock, Cog, PanelLeft, Plus, Smartphone, Users, X } from 'lucide-react'
import { useI18n } from '../i18n/i18n'
import { handleHeaderDoubleClick } from './shell-common'
import type { RailTab } from './Rail'

/**
 * Devin 式 38px L 型顶栏：
 * - 左侧与 52px 图标轨融成同一张哑光底托（--layout-ground）；
 * - 承载侧栏收起开关（⌘B）、当前角色名、主会话标签、副视图标签（设置/角色/任务/机器人，带关闭）与快捷新建。
 */
export function DevinTopBar({
  railTab,
  settingsOpen,
  listCollapsed,
  sessionTitle,
  sessionStreaming,
  sessionAttention,
  personaName,
  onToggleSidebar,
  onSelectChatView,
  onCloseSecondaryView,
  onNewSession
}: {
  railTab: RailTab
  settingsOpen: boolean
  listCollapsed: boolean
  sessionTitle: string
  sessionStreaming: boolean
  sessionAttention: boolean
  personaName: string
  onToggleSidebar: () => void
  onSelectChatView: () => void
  onCloseSecondaryView: () => void
  onNewSession: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const chatActive = railTab === 'chats' && !settingsOpen
  const hasSecondary = settingsOpen || railTab !== 'chats'

  const secondaryIcon = settingsOpen ? (
    <Cog size={13} />
  ) : railTab === 'roster' ? (
    <Users size={13} />
  ) : railTab === 'tasks' ? (
    <AlarmClock size={13} />
  ) : (
    <Smartphone size={13} />
  )

  const secondaryLabel = settingsOpen
    ? t('cf.settings')
    : railTab === 'roster'
      ? t('cf.tabRoster')
      : railTab === 'tasks'
        ? t('cf.tabTasks')
        : t('bots.title')

  const dotClass = sessionAttention
    ? 'is-attention'
    : sessionStreaming
      ? 'is-streaming'
      : 'is-idle'

  return (
    <header className="cf-topbar" onDoubleClick={handleHeaderDoubleClick}>
      <div className="cf-topbar__cluster">
        <button
          type="button"
          className="cf-topbar__icon"
          title={listCollapsed ? t('cf.expandList') : t('cf.collapseList')}
          aria-label={listCollapsed ? t('cf.expandList') : t('cf.collapseList')}
          onClick={onToggleSidebar}
        >
          <PanelLeft size={15} />
        </button>

        {personaName && <span className="cf-topbar__mode">{personaName}</span>}

        <div className="cf-topbar__tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={chatActive}
            className={`cf-topbar__tab${chatActive ? ' is-active' : ''}`}
            onClick={onSelectChatView}
            title={sessionTitle}
          >
            <span className={`cf-topbar__dot ${dotClass}`} aria-hidden="true" />
            <span className="cf-topbar__tablabel">{sessionTitle}</span>
          </button>

          {hasSecondary && (
            <div className="cf-topbar__tab is-active is-secondary" role="tab" aria-selected="true">
              <span className="cf-topbar__secicon">{secondaryIcon}</span>
              <span className="cf-topbar__tablabel">{secondaryLabel}</span>
              <button
                type="button"
                className="cf-topbar__tabclose"
                title={t('common.close')}
                aria-label={t('common.close')}
                onClick={onCloseSecondaryView}
              >
                <X size={12} />
              </button>
            </div>
          )}

          <button
            type="button"
            className="cf-topbar__icon"
            title={t('cf.newChat')}
            aria-label={t('cf.newChat')}
            onClick={onNewSession}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>
    </header>
  )
}
