/**
 * 对话分叉视觉组件：
 * 1. AssistantActionBar：已完成助手消息底部的悬停快捷操作栏（复制可见回复 + 从此轮分叉）
 * 2. ThreadForkBadge：左侧边栏对话行状态区的分支图标徽标
 * 3. ForkLineageChip：对话顶部标题栏角色名旁的来源跳转 / 已删除只读胶囊
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, GitBranch } from 'lucide-react'
import type { ForkedFromMeta } from '../../../shared/chat-protocol'
import { splitProcess } from '../features/chat/blocks'
import { useI18n } from '../i18n/i18n'
import { type ChatBlock, useChatActions, useChatState } from '../store/chat'
import { fill } from './shell-common'
import './fork-chat.css'

/**
 * 提取助手消息可供复制的正文：优先取折叠「工作过程」之外的最终可见回复文本，
 * 避免把工具调用期间的步骤旁白混入剪贴板；若最终可见区尚无文本（如中途停止）则回退全部非空文本块。
 */
function extractAssistantCopyText(blocks: ChatBlock[]): string {
  const joinTexts = (list: ChatBlock[]): string =>
    list
      .filter((b): b is Extract<ChatBlock, { kind: 'text' }> => b.kind === 'text' && b.text.trim().length > 0)
      .map((b) => b.text.trim())
      .join('\n\n')

  const split = splitProcess(blocks, false)
  if (!split) return joinTexts(blocks)
  return joinTexts(split.visible) || joinTexts(blocks)
}

function writeClipboard(text: string): void {
  if (!text) return
  void window.deva?.clipboard?.writeText(text).catch(() => {
    void navigator.clipboard?.writeText(text).catch(() => {})
  })
}

export function AssistantActionBar({
  blocks,
  latest,
  canFork,
  turn,
  onForkTurn
}: {
  blocks: ChatBlock[]
  latest: boolean
  canFork: boolean
  turn?: number
  onForkTurn?: (turn: number) => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    []
  )

  const copyText = useMemo(() => extractAssistantCopyText(blocks), [blocks])
  const forkTurn = canFork && onForkTurn && typeof turn === 'number' && turn >= 0 ? turn : null

  if (!copyText && forkTurn === null) return null

  const onCopy = (): void => {
    writeClipboard(copyText)
    setCopied(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setCopied(false)
    }, 1500)
  }

  return (
    <div className={`cf-msg__actions${latest ? ' is-latest' : ''}`}>
      {copyText && (
        <button
          type="button"
          className={`cf-msg__actbtn${copied ? ' is-copied' : ''}`}
          title={t(copied ? 'cf.fork.copied' : 'cf.fork.copyReply')}
          aria-label={t(copied ? 'cf.fork.copied' : 'cf.fork.copyReply')}
          onClick={onCopy}
        >
          {copied ? <Check size={13.5} /> : <Copy size={13.5} />}
        </button>
      )}
      {forkTurn !== null && onForkTurn && (
        <button
          type="button"
          className="cf-msg__actbtn"
          title={t('cf.fork.here')}
          aria-label={t('cf.fork.here')}
          onClick={() => onForkTurn(forkTurn)}
        >
          <GitBranch size={13.5} />
        </button>
      )}
    </div>
  )
}

export function ThreadForkBadge({ forkedFrom }: { forkedFrom: ForkedFromMeta }): React.JSX.Element {
  const { t } = useI18n()
  const originTitle = forkedFrom.title.trim() || t('chat.untitled')
  return (
    <span className="cf-thread__badge" title={fill(t('cf.fork.from'), { title: originTitle })}>
      <GitBranch size={12} />
    </span>
  )
}

export function ForkLineageChip({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const { t } = useI18n()
  const { sessions } = useChatState()
  const { selectSession } = useChatActions()

  const current = useMemo(() => sessions.find((s) => s.id === sessionId), [sessions, sessionId])
  const origin = current?.forkedFrom
  const parent = useMemo(
    () => (origin ? sessions.find((s) => s.id === origin.sessionId) : undefined),
    [sessions, origin]
  )

  if (!origin) return null

  const titleText = (parent?.title || origin.title || t('chat.untitled')).trim()
  const label = fill(t('cf.fork.from'), { title: titleText })

  if (parent) {
    return (
      <button
        type="button"
        className="cf-fork-chip is-link"
        title={fill(t('cf.fork.jumpOrigin'), { title: titleText })}
        onClick={() => selectSession(parent.id)}
      >
        <GitBranch size={11} />
        <span className="cf-fork-chip__text">{label}</span>
      </button>
    )
  }

  return (
    <span className="cf-fork-chip is-gone" title={`${label} · ${t('cf.fork.originDeleted')}`}>
      <GitBranch size={11} />
      <span className="cf-fork-chip__text">{label}</span>
    </span>
  )
}
