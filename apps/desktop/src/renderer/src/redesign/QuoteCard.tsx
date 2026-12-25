import { forwardRef } from 'react'
import { X } from 'lucide-react'
import { useI18n } from '../i18n/i18n'
import { quotePlain } from './ConvMessage'
import './quote-card.css'

export interface QuoteCardProps {
  /** Markdown 引用原文（`> ` 格式）。 */
  quote: string
  /** 移除引用并把焦点交还输入框。 */
  onRemove: () => void
  /** 退出卡片选中态并把光标移回输入框最开头（不删除引用）。 */
  onFocusEditorStart: () => void
  /** 侧边聊天窄盒使用的紧凑尺寸。 */
  compact?: boolean
}

/** 左上角开引号（`“`）矢量字形：跨平台保持一致粗细与基线。 */
function OpeningQuoteGlyph({ size = 14 }: { size?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M6.4 3.2C3.9 4.5 2.3 6.8 2.3 9.7c0 1.8 1.1 2.9 2.4 2.9 1.3 0 2.3-1 2.3-2.3 0-1.2-.9-2.1-2.1-2.2.2-1.5 1-2.8 2.3-3.7L6.4 3.2Zm6.8 0c-2.5 1.3-4.1 3.6-4.1 6.5 0 1.8 1.1 2.9 2.4 2.9 1.3 0 2.3-1 2.3-2.3 0-1.2-.9-2.1-2.1-2.2.2-1.5 1-2.8 2.3-3.7l-.8-1.2Z" />
    </svg>
  )
}

/**
 * 输入框内嵌引用卡片（Antigravity 风格）：
 * - 点击卡片或从输入框开头按 Backspace / ArrowUp 可聚焦选中（高亮强调色边框与聚焦环）；
 * - 聚焦卡片时按 Backspace / Delete 删除引用并回到输入框；按 ArrowDown / Escape 取消选中并回到输入框开头。
 */
export const QuoteCard = forwardRef<HTMLDivElement, QuoteCardProps>(function QuoteCard(
  { quote, onRemove, onFocusEditorStart, compact = false },
  ref
) {
  const { t } = useI18n()
  const fullText = quotePlain(quote, true)
  const displayText = quotePlain(quote) || fullText.replace(/\s+/g, ' ').trim()
  const removeLabel = t('cf.quoteRemove')

  return (
    <div
      ref={ref}
      role="group"
      tabIndex={0}
      className={`cf-quotecard${compact ? ' cf-quotecard--compact' : ''}`}
      title={fullText}
      onClick={(e) => {
        if (!(e.target instanceof Element && e.target.closest('.cf-quotecard__x'))) {
          e.currentTarget.focus({ preventScroll: true })
        }
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        const plain = !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey
        if (plain && (e.key === 'Backspace' || e.key === 'Delete')) {
          e.preventDefault()
          e.stopPropagation()
          onRemove()
          return
        }
        if (plain && (e.key === 'ArrowDown' || e.key === 'Escape')) {
          e.preventDefault()
          e.stopPropagation()
          onFocusEditorStart()
        }
      }}
    >
      <span className="cf-quotecard__mark" aria-hidden="true">
        <OpeningQuoteGlyph size={compact ? 13 : 14} />
      </span>
      <span className="cf-quotecard__text">{displayText}</span>
      <button
        type="button"
        tabIndex={-1}
        className="cf-quotecard__x"
        title={removeLabel}
        aria-label={removeLabel}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation()
          onRemove()
        }}
      >
        <X size={compact ? 12 : 13} />
      </button>
    </div>
  )
})
