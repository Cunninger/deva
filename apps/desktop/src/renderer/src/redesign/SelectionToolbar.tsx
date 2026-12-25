import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n/i18n'
import { quoteOf } from './ConvMessage'
import './side-chat.css'

/**
 * 主对话消息流划词悬浮操作条：
 * 用户在消息正文/代码块中划选非空文本后，于选区正上方居中弹出双按钮圆角胶囊：
 * 「添加到对话」（写入主对话输入框引用条） | 「在侧边聊天中提问」（打开右侧侧边追问面板）。
 */

const BAR_GAP = 8
const FLIP_TOP_MARGIN = 46
const EDGE_PAD = 10

const EXCLUDED_SELECTOR =
  'textarea, input, [contenteditable="true"], button, .cf-selbar, .select-menu, .ask:not(.is-answered)'

interface SelectionBarState {
  quote: string
  anchorX: number
  topY: number
  bottomY: number
  boundsLeft: number
  boundsRight: number
  boundsTop: number
}

function nodeElement(node: Node | null): Element | null {
  return node instanceof Element ? node : (node?.parentElement ?? null)
}

function readValidSelection(container: HTMLElement | null): SelectionBarState | null {
  if (!container) return null
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  if (!sel.toString().trim()) return null

  const anchorEl = nodeElement(sel.anchorNode)
  const focusEl = nodeElement(sel.focusNode)
  if (!anchorEl || !focusEl) return null
  if (!container.contains(anchorEl) || !container.contains(focusEl)) return null
  if (anchorEl.closest(EXCLUDED_SELECTOR) || focusEl.closest(EXCLUDED_SELECTOR)) return null

  const range = sel.getRangeAt(0)
  const commonEl = nodeElement(range.commonAncestorContainer)
  if (!commonEl || !container.contains(commonEl)) return null

  const quote = quoteOf(sel)
  if (!quote) return null

  const rawRects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
  const box = range.getBoundingClientRect()
  if (rawRects.length === 0 && box.width === 0 && box.height === 0) return null

  const first = rawRects[0] ?? box
  const last = rawRects[rawRects.length - 1] ?? box
  const containerBox = container.getBoundingClientRect()

  // 单行选区按该行水平居中；跨多行按整体选区框水平居中。
  const anchorX =
    rawRects.length === 1 ? first.left + first.width / 2 : box.left + box.width / 2

  return {
    quote,
    anchorX,
    topY: first.top,
    bottomY: last.bottom,
    boundsLeft: containerBox.left,
    boundsRight: containerBox.right,
    boundsTop: Math.max(0, containerBox.top)
  }
}

export function SelectionToolbar({
  containerRef,
  sessionId,
  disabled,
  onAddToChat,
  onAskSideChat
}: {
  containerRef: React.RefObject<HTMLElement | null>
  sessionId: string
  disabled?: boolean
  onAddToChat: (quote: string) => void
  onAskSideChat: (quote: string) => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  const [bar, setBar] = useState<SelectionBarState | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const barRef = useRef<HTMLDivElement>(null)

  const hide = useCallback(() => {
    setBar((prev) => (prev ? null : prev))
    setPos((prev) => (prev ? null : prev))
  }, [])

  const evaluate = useCallback(() => {
    if (disabled) {
      hide()
      return
    }
    const next = readValidSelection(containerRef.current)
    if (!next) {
      hide()
      return
    }
    setBar(next)
  }, [containerRef, disabled, hide])

  useEffect(() => {
    hide()
  }, [sessionId, disabled, hide])

  useEffect(() => {
    if (disabled) return
    let raf = 0

    const onMouseUp = (e: MouseEvent): void => {
      if (e.button !== 0) return
      if (barRef.current && e.target instanceof Node && barRef.current.contains(e.target)) return
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(evaluate)
    }

    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        hide()
        return
      }
      if (e.shiftKey || e.key.startsWith('Arrow')) {
        cancelAnimationFrame(raf)
        raf = requestAnimationFrame(evaluate)
      }
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') hide()
    }

    const onSelectionChange = (): void => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        hide()
        return
      }
      const container = containerRef.current
      const anchorEl = nodeElement(sel.anchorNode)
      if (!container || !anchorEl || !container.contains(anchorEl)) hide()
    }

    const container = containerRef.current
    document.addEventListener('mouseup', onMouseUp)
    document.addEventListener('keyup', onKeyUp)
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('selectionchange', onSelectionChange)
    window.addEventListener('resize', hide)
    container?.addEventListener('scroll', hide, { passive: true })
    container?.addEventListener('contextmenu', hide)

    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('selectionchange', onSelectionChange)
      window.removeEventListener('resize', hide)
      container?.removeEventListener('scroll', hide)
      container?.removeEventListener('contextmenu', hide)
    }
  }, [containerRef, disabled, evaluate, hide])

  useLayoutEffect(() => {
    if (!bar) return
    const el = barRef.current
    const width = el?.offsetWidth ?? 240
    const height = el?.offsetHeight ?? 34
    const half = width / 2
    const minX = bar.boundsLeft + EDGE_PAD + half
    const maxX = Math.max(minX, bar.boundsRight - EDGE_PAD - half)
    const left = Math.min(Math.max(bar.anchorX, minX), maxX)
    const placeBelow = bar.topY - bar.boundsTop < height + BAR_GAP + 8 || bar.topY < FLIP_TOP_MARGIN
    const top = placeBelow ? bar.bottomY + BAR_GAP : bar.topY - height - BAR_GAP
    setPos({ left: Math.round(left), top: Math.round(top) })
  }, [bar])

  if (!bar || disabled) return null

  const consume = (action: (quote: string) => void): void => {
    const q = bar.quote
    window.getSelection()?.removeAllRanges()
    hide()
    action(q)
  }

  return createPortal(
    <div
      ref={barRef}
      className="cf-selbar"
      role="toolbar"
      style={
        pos
          ? { left: `${pos.left}px`, top: `${pos.top}px` }
          : { left: `${Math.round(bar.anchorX)}px`, top: `${Math.round(bar.topY - 42)}px`, visibility: 'hidden' }
      }
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <button
        type="button"
        className="cf-selbar__btn"
        onClick={() => consume(onAddToChat)}
      >
        {t('cf.selectionAddToChat')}
      </button>
      <span className="cf-selbar__sep" aria-hidden="true" />
      <button
        type="button"
        className="cf-selbar__btn"
        onClick={() => consume(onAskSideChat)}
      >
        {t('cf.selectionAskSide')}
      </button>
    </div>,
    document.body
  )
}
