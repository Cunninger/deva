/**
 * 全局默认权限模式的渲染层同步存储（真源为 ~/.deva/config.json 的 defaultPermMode，缺省 acceptEdits）。
 * 设置页更改时即时通知所有未显式绑定会话级 permMode 的对话更新生效模式，同时经 config.set 原子落盘。
 */
import { useSyncExternalStore } from 'react'
import { isPermMode, type PermMode } from '../../../shared/chat-protocol'

const FALLBACK_PERM_MODE: PermMode = 'acceptEdits'

let cachedMode: PermMode | null = null
const listeners = new Set<() => void>()

export function getDefaultPermMode(): PermMode {
  if (cachedMode) return cachedMode
  const raw = window.deva?.config?.getSync?.()?.defaultPermMode
  cachedMode = isPermMode(raw) ? raw : FALLBACK_PERM_MODE
  return cachedMode
}

export function setDefaultPermMode(mode: PermMode): void {
  if (!isPermMode(mode)) return
  cachedMode = mode
  void window.deva?.config?.set?.({ defaultPermMode: mode })
  for (const fn of listeners) fn()
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

export function useDefaultPermMode(): PermMode {
  return useSyncExternalStore(subscribe, getDefaultPermMode)
}
