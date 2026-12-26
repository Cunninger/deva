/**
 * 输入框工具条上的分级权限模式贴片（排在思考等级后面）。
 *
 * 三档：
 * - ask（逐次确认）：修改文件、执行命令、创建技能/MCP、调用外部 MCP 前均询问
 * - acceptEdits（自动接受编辑，默认）：已挂载工作区内文件编辑与记忆写入自动放行，命令/工作区外写入/外部工具需确认
 * - auto（全自动）：全部自动放行（贴片以琥珀色轻微高亮提示）
 *
 * 切换语义：只改当前对话（成员子会话单独切换后标记 permSet，不再被主对话覆盖）；全局默认在「设置 › 通用」修改。
 */
import { useEffect, useState } from 'react'
import { Check, ShieldAlert, ShieldCheck, Zap, type LucideIcon } from 'lucide-react'
import type { PermMode } from '../../../shared/chat-protocol'
import { useChatActions, useChatState } from '../store/chat'
import { useI18n } from '../i18n/i18n'

const MODES: readonly PermMode[] = ['ask', 'acceptEdits', 'auto']

const MODE_ICON: Record<PermMode, LucideIcon> = {
  ask: ShieldAlert,
  acceptEdits: ShieldCheck,
  auto: Zap
}

export function PermPicker({
  current,
  open,
  onToggle,
  onPick
}: {
  current: PermMode
  open: boolean
  onToggle: () => void
  onPick: (mode: PermMode) => void
}): React.JSX.Element {
  const { t } = useI18n()
  const Icon = MODE_ICON[current]
  const title = `${t('chat.perm.title')}：${t(`chat.perm.modes.${current}`)}`
  return (
    <div className="model-pick">
      <button
        className={`chip cf-mp__perm${current === 'auto' ? ' is-auto' : ''}${open ? ' is-open' : ''}`}
        type="button"
        title={open ? undefined : title}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onToggle}
      >
        <Icon size={13} />
        <span className="chip__label">{t(`chat.perm.short.${current}`)}</span>
      </button>
      {open && (
        <div className="model-pick__menu" role="menu" aria-label={t('chat.perm.title')}>
          {MODES.map((m) => {
            const on = m === current
            const MIcon = MODE_ICON[m]
            return (
              <button
                key={m}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                className={`model-pick__item${on ? ' is-active' : ''}`}
                onClick={() => onPick(m)}
              >
                <MIcon size={14} className={`cf-mp__picon${m === 'auto' ? ' is-auto' : ''}`} />
                <span className="model-pick__name cf-mp__eftext">
                  <span>{t(`chat.perm.modes.${m}`)}</span>
                  <span className="cf-mp__efhint">{t(`chat.perm.hints.${m}`)}</span>
                </span>
                <span className="cf-mp__check">{on && <Check size={14} className="model-pick__check" />}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** 置于输入框左侧作用域组的自包含权限贴片（窄屏保持 flex-shrink: 0 始终可见）。 */
export function ComposerPermControl(): React.JSX.Element {
  const { currentBinding, currentSessionId } = useChatState()
  const { setSessionPermMode } = useChatActions()
  const [open, setOpen] = useState(false)

  useEffect(() => setOpen(false), [currentSessionId])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])

  return (
    <div className="cf-bar-perm">
      {open && <div className="model-pick__backdrop" onClick={() => setOpen(false)} />}
      <PermPicker
        current={currentBinding.effectivePermMode}
        open={open}
        onToggle={() => setOpen((v) => !v)}
        onPick={(mode) => {
          setSessionPermMode(mode)
          setOpen(false)
        }}
      />
    </div>
  )
}
