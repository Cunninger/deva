import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import type { PreviewKind } from '../../../../shared/preview'

/**
 * 右侧 Artifacts 预览上下文（按主会话 ID 内存隔离）。
 *
 * 通过 Context 让深层的 Markdown CodeBlock 与 DeliverablesCard 直接唤起右侧预览抽屉，
 * 无需向 >800 行的 ChatFirstShell / Conversation / blocks 层层穿透回调。
 */

export type RightDockTab = 'changes' | 'preview' | 'sidechat'

export type PreviewTarget =
  | {
      id: string
      source: 'inline'
      sessionId: string
      kind: 'html' | 'svg' | 'mermaid'
      title: string
      code: string
    }
  | {
      id: string
      source: 'deliverable'
      sessionId: string
      toolUseId: string
      index: number
      kind: PreviewKind
      title: string
      openable?: boolean
    }

export interface SessionPreviewState {
  open: boolean
  target: PreviewTarget | null
  changesOpen: boolean
  focusedChangeRel: string | null
  activeTab: RightDockTab
}

const EMPTY_PREVIEW_STATE: SessionPreviewState = {
  open: false,
  target: null,
  changesOpen: false,
  focusedChangeRel: null,
  activeTab: 'preview'
}

export interface PreviewController {
  currentSessionId: string
  state: SessionPreviewState
  openPreview: (target: PreviewTarget) => void
  closePreview: () => void
  openChanges: (focusRel?: string | null) => void
  closeChanges: () => void
  toggleChanges: () => void
  setRightTab: (tab: RightDockTab) => void
  notifySideChatOpened: () => void
}

const PreviewContext = createContext<PreviewController | null>(null)

export function PreviewProvider({
  currentSessionId,
  aliveSessionIds,
  children
}: {
  currentSessionId: string
  aliveSessionIds: ReadonlySet<string>
  children: ReactNode
}): React.JSX.Element {
  const [bySession, setBySession] = useState<Record<string, SessionPreviewState>>({})

  // 主会话被删除时同步释放对应的内存预览记录。
  useEffect(() => {
    setBySession((prev) => {
      const dead = Object.keys(prev).filter((sid) => sid !== currentSessionId && !aliveSessionIds.has(sid))
      if (dead.length === 0) return prev
      const next = { ...prev }
      for (const sid of dead) delete next[sid]
      return next
    })
  }, [aliveSessionIds, currentSessionId])

  const openPreview = useCallback(
    (target: PreviewTarget) => {
      const sid = target.sessionId || currentSessionId
      if (!sid) return
      setBySession((prev) => {
        const cur = prev[sid] ?? EMPTY_PREVIEW_STATE
        return {
          ...prev,
          [sid]: {
            ...cur,
            open: true,
            target,
            activeTab: 'preview'
          }
        }
      })
    },
    [currentSessionId]
  )

  const closePreview = useCallback(() => {
    if (!currentSessionId) return
    setBySession((prev) => {
      const cur = prev[currentSessionId]
      if (!cur || !cur.open) return prev
      return {
        ...prev,
        [currentSessionId]: {
          ...cur,
          open: false,
          activeTab: cur.changesOpen ? 'changes' : 'sidechat'
        }
      }
    })
  }, [currentSessionId])

  const openChanges = useCallback(
    (focusRel: string | null = null) => {
      if (!currentSessionId) return
      setBySession((prev) => {
        const cur = prev[currentSessionId] ?? EMPTY_PREVIEW_STATE
        return {
          ...prev,
          [currentSessionId]: {
            ...cur,
            changesOpen: true,
            focusedChangeRel: focusRel,
            activeTab: 'changes'
          }
        }
      })
    },
    [currentSessionId]
  )

  const closeChanges = useCallback(() => {
    if (!currentSessionId) return
    setBySession((prev) => {
      const cur = prev[currentSessionId]
      if (!cur || !cur.changesOpen) return prev
      return {
        ...prev,
        [currentSessionId]: {
          ...cur,
          changesOpen: false,
          focusedChangeRel: null,
          activeTab: cur.open && cur.target !== null ? 'preview' : 'sidechat'
        }
      }
    })
  }, [currentSessionId])

  const toggleChanges = useCallback(() => {
    if (!currentSessionId) return
    setBySession((prev) => {
      const cur = prev[currentSessionId] ?? EMPTY_PREVIEW_STATE
      if (cur.changesOpen && cur.activeTab === 'changes') {
        return {
          ...prev,
          [currentSessionId]: {
            ...cur,
            changesOpen: false,
            focusedChangeRel: null,
            activeTab: cur.open && cur.target !== null ? 'preview' : 'sidechat'
          }
        }
      }
      return {
        ...prev,
        [currentSessionId]: {
          ...cur,
          changesOpen: true,
          activeTab: 'changes'
        }
      }
    })
  }, [currentSessionId])

  const setRightTab = useCallback(
    (tab: RightDockTab) => {
      if (!currentSessionId) return
      setBySession((prev) => {
        const cur = prev[currentSessionId] ?? EMPTY_PREVIEW_STATE
        if (cur.activeTab === tab) return prev
        return {
          ...prev,
          [currentSessionId]: { ...cur, activeTab: tab }
        }
      })
    },
    [currentSessionId]
  )

  const notifySideChatOpened = useCallback(() => {
    if (!currentSessionId) return
    setBySession((prev) => {
      const cur = prev[currentSessionId] ?? EMPTY_PREVIEW_STATE
      if (cur.activeTab === 'sidechat') return prev
      return {
        ...prev,
        [currentSessionId]: { ...cur, activeTab: 'sidechat' }
      }
    })
  }, [currentSessionId])

  const state = bySession[currentSessionId] ?? EMPTY_PREVIEW_STATE

  const value = useMemo<PreviewController>(
    () => ({
      currentSessionId,
      state,
      openPreview,
      closePreview,
      openChanges,
      closeChanges,
      toggleChanges,
      setRightTab,
      notifySideChatOpened
    }),
    [
      closeChanges,
      closePreview,
      currentSessionId,
      notifySideChatOpened,
      openChanges,
      openPreview,
      setRightTab,
      state,
      toggleChanges
    ]
  )

  return <PreviewContext.Provider value={value}>{children}</PreviewContext.Provider>
}

/** 在可能脱离对话外壳的场景（如设置页 Markdown 说明）中安全读取预览控制器。 */
export function usePreviewOptional(): PreviewController | null {
  return useContext(PreviewContext)
}

export function usePreview(): PreviewController {
  const ctx = useContext(PreviewContext)
  if (!ctx) throw new Error('usePreview must be used within PreviewProvider')
  return ctx
}
