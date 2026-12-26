/**
 * 发送快捷键模式（设置 → 快捷键）：
 * - 'enter'（默认）：Enter 发送，Shift+Enter 换行
 * - 'modEnter'：⌘+Enter（macOS）/ Ctrl+Enter（Windows/Linux）发送，Enter 换行
 * 持久化到 ~/.deva/config.json 的 `sendKeyMode`（localStorage 兜底）。
 */
import { useSyncExternalStore } from 'react'

export type SendKeyMode = 'enter' | 'modEnter'

const STORAGE_KEY = 'deva.sendKeyMode'

let cachedMode: SendKeyMode | null = null
const listeners = new Set<() => void>()

function isSendKeyMode(v: unknown): v is SendKeyMode {
  return v === 'enter' || v === 'modEnter'
}

/** 从 config.json 同步读取（兜底 localStorage，最后默认 'enter'）。 */
export function readSendKeyMode(): SendKeyMode {
  if (cachedMode) return cachedMode
  try {
    const v = window.deva?.config?.getSync?.()?.sendKeyMode
    if (isSendKeyMode(v)) {
      cachedMode = v
      return cachedMode
    }
  } catch {
    /* config 不可用（如纯 web 预览）时回退 */
  }
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (isSendKeyMode(v)) {
      cachedMode = v
      return cachedMode
    }
  } catch {
    /* localStorage 不可用时回退默认 */
  }
  cachedMode = 'enter'
  return cachedMode
}

/** 立即生效、通知订阅组件并落盘。 */
export function saveSendKeyMode(mode: SendKeyMode): void {
  if (!isSendKeyMode(mode)) return
  cachedMode = mode
  void window.deva?.config?.set?.({ sendKeyMode: mode })
  try {
    localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    /* 忽略持久化失败 */
  }
  for (const fn of listeners) fn()
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

/** 响应式读取当前发送快捷键模式。 */
export function useSendKeyMode(): SendKeyMode {
  return useSyncExternalStore(subscribe, readSendKeyMode)
}

/** 判断 Enter 按键事件的修饰键是否符合当前发送快捷键模式。 */
export function isSendShortcut(
  e: Pick<KeyboardEvent, 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>,
  mode: SendKeyMode
): boolean {
  if (e.shiftKey || e.altKey) return false
  if (mode === 'modEnter') return e.metaKey || e.ctrlKey
  return !e.metaKey && !e.ctrlKey
}
