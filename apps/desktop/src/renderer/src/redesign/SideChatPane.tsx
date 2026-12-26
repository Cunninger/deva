import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, MessageSquareQuote, Square, Trash2, X } from 'lucide-react'
import type { SideChatMessage } from '../../../shared/chat-protocol'
import { Markdown } from '../features/chat/Markdown'
import { useI18n } from '../i18n/i18n'
import { isSendShortcut, useSendKeyMode } from '../theme/sendKeyMode'
import { hasUsableModel, useModels } from '../store/models'
import { quotePlain, withQuote } from './ConvMessage'
import { QuoteCard } from './QuoteCard'
import {
  ResizeHandle,
  SIDECHAT_DEFAULT,
  clampSideChat,
  loadLayout,
  saveLayout
} from './resizable'
import './side-chat.css'

/**
 * 右侧「侧边聊天」面板（按主对话 sessionId 内存隔离暂存）。
 *
 * 用户在主对话划选文本点击「在侧边聊天中提问」时滑出：
 * - 携带划选片段与主对话可读上下文直接调当前对话模型做多轮纯文本流式追问；
 * - 零工具调用、不污染主对话历史、不写入会话 JSON 文件；
 * - 切换主对话时各自独立保留内存记录，删除主对话时同步中止并释放内存。
 */

export interface SideTurnItem {
  id: string
  role: 'user' | 'assistant'
  /** 用户提问正文（不含引用前缀）或助手流式生成的 Markdown 正文。 */
  text: string
  /** 用户消息附带的 Markdown 引用原文（`> ` 格式）。 */
  quote?: string
  /** 请求异常时的错误说明。 */
  error?: string
}

export interface SideThreadState {
  open: boolean
  messages: SideTurnItem[]
  quote: string
  draft: string
  requestId: string | null
}

const EMPTY_THREAD: SideThreadState = {
  open: false,
  messages: [],
  quote: '',
  draft: '',
  requestId: null
}

let sideSeq = 0
function nextSideId(prefix: string): string {
  sideSeq += 1
  return `${prefix}-${Date.now().toString(36)}-${sideSeq.toString(36)}`
}

export interface SideChatController {
  thread: SideThreadState
  focusNonce: number
  openWithQuote: (quote: string) => void
  close: () => void
  clear: () => void
  setQuote: (quote: string) => void
  setDraft: (draft: string) => void
  send: () => Promise<void>
  stop: () => void
}

export function useSideChatController(
  currentSessionId: string,
  aliveSessionIds: ReadonlySet<string>,
  currentModelRef?: string
): SideChatController {
  const { t } = useI18n()
  const { providers, activeModelId } = useModels()
  const [threads, setThreads] = useState<Record<string, SideThreadState>>({})
  const threadsRef = useRef(threads)
  threadsRef.current = threads
  const [focusNonce, setFocusNonce] = useState(0)

  const patchThread = useCallback(
    (sid: string, updater: (prev: SideThreadState) => SideThreadState) => {
      if (!sid) return
      setThreads((prev) => {
        const cur = prev[sid] ?? EMPTY_THREAD
        const next = updater(cur)
        if (next === cur) return prev
        return { ...prev, [sid]: next }
      })
    },
    []
  )

  // 订阅主进程侧边流式事件（按 sessionId + requestId 精确路由，切换会话期间后台流仍正常落入原线程）。
  useEffect(() => {
    return window.deva.chat.onSideEvent((ev) => {
      setThreads((prev) => {
        const cur = prev[ev.sessionId]
        if (!cur || cur.requestId !== ev.requestId) return prev
        if (ev.type === 'text_delta') {
          const msgs = [...cur.messages]
          const last = msgs[msgs.length - 1]
          if (last && last.role === 'assistant') {
            msgs[msgs.length - 1] = { ...last, text: last.text + ev.text }
          }
          return { ...prev, [ev.sessionId]: { ...cur, messages: msgs } }
        }
        if (ev.type === 'error') {
          const msgs = [...cur.messages]
          const last = msgs[msgs.length - 1]
          if (last && last.role === 'assistant') {
            msgs[msgs.length - 1] = { ...last, error: ev.message }
          }
          return { ...prev, [ev.sessionId]: { ...cur, messages: msgs } }
        }
        if (ev.type === 'done') {
          return { ...prev, [ev.sessionId]: { ...cur, requestId: null } }
        }
        return prev
      })
    })
  }, [])

  // 主对话被删除时，立即中止其正在进行的侧边请求并释放内存。
  useEffect(() => {
    const existing = Object.keys(threadsRef.current)
    const removed = existing.filter((sid) => sid !== currentSessionId && !aliveSessionIds.has(sid))
    if (removed.length === 0) return
    for (const sid of removed) {
      const reqId = threadsRef.current[sid]?.requestId
      if (reqId) void window.deva.chat.sideAbort(reqId).catch(() => undefined)
    }
    setThreads((prev) => {
      const next = { ...prev }
      for (const sid of removed) delete next[sid]
      return next
    })
  }, [aliveSessionIds, currentSessionId])

  const openWithQuote = useCallback(
    (quote: string) => {
      if (!currentSessionId) return
      patchThread(currentSessionId, (cur) => ({ ...cur, open: true, quote }))
      setFocusNonce((n) => n + 1)
    },
    [currentSessionId, patchThread]
  )

  const close = useCallback(() => {
    if (!currentSessionId) return
    patchThread(currentSessionId, (cur) => (cur.open ? { ...cur, open: false } : cur))
  }, [currentSessionId, patchThread])

  const clear = useCallback(() => {
    if (!currentSessionId) return
    const reqId = threadsRef.current[currentSessionId]?.requestId
    if (reqId) void window.deva.chat.sideAbort(reqId).catch(() => undefined)
    patchThread(currentSessionId, (cur) => ({
      ...cur,
      messages: [],
      requestId: null
    }))
    setFocusNonce((n) => n + 1)
  }, [currentSessionId, patchThread])

  const setQuote = useCallback(
    (quote: string) => {
      if (!currentSessionId) return
      patchThread(currentSessionId, (cur) => ({ ...cur, quote }))
    },
    [currentSessionId, patchThread]
  )

  const setDraft = useCallback(
    (draft: string) => {
      if (!currentSessionId) return
      patchThread(currentSessionId, (cur) => ({ ...cur, draft }))
    },
    [currentSessionId, patchThread]
  )

  const stop = useCallback(() => {
    if (!currentSessionId) return
    const reqId = threadsRef.current[currentSessionId]?.requestId
    if (!reqId) return
    void window.deva.chat.sideAbort(reqId).catch(() => undefined)
    patchThread(currentSessionId, (cur) => ({ ...cur, requestId: null }))
  }, [currentSessionId, patchThread])

  const send = useCallback(async () => {
    const sid = currentSessionId
    if (!sid) return
    const cur = threadsRef.current[sid] ?? EMPTY_THREAD
    if (cur.requestId) return
    const body = cur.draft.trim()
    const quote = cur.quote.trim()
    if (!body && !quote) return

    const userMsg: SideTurnItem = {
      id: nextSideId('su'),
      role: 'user',
      text: body,
      ...(quote ? { quote } : {})
    }

    if (!hasUsableModel(providers)) {
      const assistantErr: SideTurnItem = {
        id: nextSideId('sa'),
        role: 'assistant',
        text: '',
        error: t('cf.sideChatNoModel')
      }
      patchThread(sid, (prev) => ({
        ...prev,
        messages: [...prev.messages, userMsg, assistantErr],
        quote: '',
        draft: ''
      }))
      return
    }

    const requestId = nextSideId('sreq')
    const assistantMsg: SideTurnItem = {
      id: nextSideId('sa'),
      role: 'assistant',
      text: ''
    }
    const nextHistory = [...cur.messages, userMsg]
    const payloadMessages: SideChatMessage[] = nextHistory
      .filter((m) => !m.error || m.text.trim())
      .map((m) => ({
        role: m.role,
        content: m.role === 'user' ? withQuote(m.quote ?? '', m.text) : m.text
      }))
      .filter((m) => m.content.trim().length > 0)

    patchThread(sid, (prev) => ({
      ...prev,
      messages: [...nextHistory, assistantMsg],
      quote: '',
      draft: '',
      requestId
    }))

    try {
      const res = await window.deva.chat.sideAsk({
        requestId,
        sessionId: sid,
        messages: payloadMessages,
        modelRef: currentModelRef || activeModelId || undefined
      })
      if (!res.ok) {
        patchThread(sid, (prev) => {
          const msgs = [...prev.messages]
          const last = msgs[msgs.length - 1]
          if (last && last.id === assistantMsg.id) {
            msgs[msgs.length - 1] = {
              ...last,
              error: res.reason === 'no-model' ? t('cf.sideChatNoModel') : 'Empty request'
            }
          }
          return { ...prev, messages: msgs, requestId: null }
        })
      }
    } catch (err) {
      patchThread(sid, (prev) => {
        const msgs = [...prev.messages]
        const last = msgs[msgs.length - 1]
        if (last && last.id === assistantMsg.id) {
          msgs[msgs.length - 1] = {
            ...last,
            error: (err as Error)?.message ?? String(err)
          }
        }
        return { ...prev, messages: msgs, requestId: null }
      })
    }
  }, [activeModelId, currentModelRef, currentSessionId, patchThread, providers, t])

  return {
    thread: threads[currentSessionId] ?? EMPTY_THREAD,
    focusNonce,
    openWithQuote,
    close,
    clear,
    setQuote,
    setDraft,
    send,
    stop
  }
}

export function SideChatPane({
  controller,
  viewportW,
  leftOccupied,
  headerLead,
  hidden = false
}: {
  controller: SideChatController
  viewportW: number
  leftOccupied: number
  /** 当右侧预览抽屉与侧边提问同时有内容时，由外层传入双标签切换器替换静态标题。 */
  headerLead?: React.ReactNode
  /** 共享右侧槽位当前激活预览标签时保持挂载并隐藏，保留滚动位置与输入框状态。 */
  hidden?: boolean
}): React.JSX.Element | null {
  const { t } = useI18n()
  const sendKeyMode = useSendKeyMode()
  const { thread, focusNonce, close, clear, setQuote, setDraft, send, stop } = controller

  const [width, setWidth] = useState<number>(() => loadLayout().sideChatWidth ?? SIDECHAT_DEFAULT)
  const widthRef = useRef(width)
  widthRef.current = width
  const shownWidth = clampSideChat(width, viewportW, leftOccupied)

  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const quoteCardRef = useRef<HTMLDivElement>(null)

  // 点击「在侧边聊天中提问」或清空后自动聚焦输入框（隐藏态不抢夺预览区焦点）。
  useEffect(() => {
    if (!thread.open || hidden) return
    const raf = requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      const len = el.value.length
      el.setSelectionRange(len, len)
    })
    return () => cancelAnimationFrame(raf)
  }, [thread.open, hidden, focusNonce])

  // 输入框自适应高度。
  useLayoutEffect(() => {
    if (!thread.open) return
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }, [thread.open, thread.draft])

  // 消息增长时若贴底则自动滚到底。
  useEffect(() => {
    if (!thread.open || !stickRef.current) return
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [thread.open, thread.messages])

  if (!thread.open) return null

  const streaming = thread.requestId !== null
  const canSend = !streaming && (Boolean(thread.draft.trim()) || Boolean(thread.quote.trim()))
  const canClear = streaming || thread.messages.length > 0

  return (
    <aside className="cf-sidechat" hidden={hidden} style={{ width: `${shownWidth}px` }}>
      <ResizeHandle
        axis="x"
        invert
        value={shownWidth}
        className="cf-sidechat__resizer"
        title={t('cf.sideChatResize')}
        onChange={(v) => setWidth(clampSideChat(v, viewportW, leftOccupied))}
        onCommit={() => saveLayout({ sideChatWidth: widthRef.current })}
        onReset={() => {
          setWidth(SIDECHAT_DEFAULT)
          saveLayout({ sideChatWidth: undefined })
        }}
      />

      <header className="cf-sidechat__head">
        {headerLead ?? (
          <div className="cf-sidechat__title">
            <MessageSquareQuote size={15} />
            <span>{t('cf.sideChatTitle')}</span>
          </div>
        )}
        <div className="cf-sidechat__actions">
          <button
            type="button"
            className="cf-sidechat__iconbtn"
            title={t('cf.sideChatClear')}
            aria-label={t('cf.sideChatClear')}
            disabled={!canClear}
            onClick={clear}
          >
            <Trash2 size={14} />
          </button>
          <button
            type="button"
            className="cf-sidechat__iconbtn"
            title={t('cf.sideChatClose')}
            aria-label={t('cf.sideChatClose')}
            onClick={close}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <div
        ref={scrollRef}
        className="cf-sidechat__msgs"
        onScroll={(e) => {
          const el = e.currentTarget
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 40
        }}
      >
        {thread.messages.length === 0 ? (
          <div className="cf-sidechat__empty">{t('cf.sideChatEmpty')}</div>
        ) : (
          thread.messages.map((m, idx) => {
            const isLast = idx === thread.messages.length - 1
            if (m.role === 'user') {
              return (
                <div key={m.id} className="cf-sidechat__msg is-user">
                  <div className="cf-sidechat__bubble">
                    {m.quote && (
                      <blockquote className="cf-sidechat__quote">
                        {quotePlain(m.quote, true)}
                      </blockquote>
                    )}
                    {m.text && <div className="cf-sidechat__usertext">{m.text}</div>}
                  </div>
                </div>
              )
            }
            return (
              <div key={m.id} className="cf-sidechat__msg is-assistant">
                <div className="cf-sidechat__reply">
                  {m.text ? (
                    <Markdown text={m.text} />
                  ) : streaming && isLast && !m.error ? (
                    <span className="cf-sidechat__cursor" aria-hidden="true" />
                  ) : null}
                </div>
                {m.error && <div className="cf-sidechat__err">{m.error}</div>}
              </div>
            )
          })
        )}
      </div>

      <footer className="cf-sidechat__foot">
        <div className="cf-sidechat__box">
          {thread.quote && (
            <QuoteCard
              ref={quoteCardRef}
              quote={thread.quote}
              compact
              onRemove={() => {
                setQuote('')
                inputRef.current?.focus({ preventScroll: true })
              }}
              onFocusEditorStart={() => {
                const el = inputRef.current
                if (!el) return
                el.focus({ preventScroll: true })
                el.setSelectionRange(0, 0)
              }}
            />
          )}
          <div className="cf-sidechat__inputrow">
            <textarea
              ref={inputRef}
              rows={1}
              className="cf-sidechat__input"
              value={thread.draft}
              placeholder={
                thread.quote || thread.messages.length === 0
                  ? t('cf.sideChatPlaceholder')
                  : t('cf.sideChatFollowUpPlaceholder')
              }
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                const plain = !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey
                if (thread.quote && plain) {
                  const el = e.currentTarget
                  if ((e.key === 'Backspace' || e.key === 'Delete') && el.value === '') {
                    e.preventDefault()
                    setQuote('')
                    return
                  }
                  if (
                    (e.key === 'Backspace' || e.key === 'ArrowUp') &&
                    el.selectionStart === 0 &&
                    el.selectionEnd === 0
                  ) {
                    e.preventDefault()
                    quoteCardRef.current?.focus({ preventScroll: true })
                    return
                  }
                }
                if (e.key === 'Enter' && isSendShortcut(e, sendKeyMode)) {
                  e.preventDefault()
                  if (canSend) {
                    stickRef.current = true
                    void send()
                  }
                }
              }}
            />
            {streaming ? (
              <button
                type="button"
                className="cf-sidechat__send is-stop"
                title={t('cf.sideChatStop')}
                aria-label={t('cf.sideChatStop')}
                onClick={stop}
              >
                <Square size={11} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                className="cf-sidechat__send"
                title={t('cf.sideChatSend')}
                aria-label={t('cf.sideChatSend')}
                disabled={!canSend}
                onClick={() => {
                  stickRef.current = true
                  void send()
                }}
              >
                <ArrowUp size={15} strokeWidth={2.4} />
              </button>
            )}
          </div>
        </div>
      </footer>
    </aside>
  )
}
