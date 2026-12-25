import { useCallback } from 'react'
import type { ChatForkError } from '../../../shared/chat-protocol'
import { useToast } from '../components/ToastProvider'
import { useI18n } from '../i18n/i18n'
import { useChatActions } from '../store/chat'

/**
 * 触发对话分叉并统一反馈结果（只订阅引用恒定的 useChatActions，不订流式状态）。
 * turn 省略表示按整段对话分叉，传入 0 基轮下标表示按闭区间 0..turn 分叉；返回是否创建成功。
 */
export function useForkConversation(): (sessionId: string, turn?: number) => Promise<boolean> {
  const { forkSession } = useChatActions()
  const { t } = useI18n()
  const toast = useToast()

  return useCallback(
    async (sessionId: string, turn?: number): Promise<boolean> => {
      const res = await forkSession(sessionId, turn)
      if (res.ok) {
        toast.show({ variant: 'success', message: t('cf.fork.done') })
        return true
      }
      const keyByError: Record<ChatForkError, string> = {
        busy: 'cf.fork.busy',
        empty: 'cf.fork.empty',
        'bad-turn': 'cf.fork.badTurn',
        unsupported: 'cf.fork.unsupported',
        'no-session': 'cf.fork.failed'
      }
      toast.show({ variant: 'warning', message: t(keyByError[res.error] ?? 'cf.fork.failed') })
      return false
    },
    [forkSession, t, toast]
  )
}
