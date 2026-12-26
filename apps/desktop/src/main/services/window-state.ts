import { screen, type BrowserWindow } from 'electron'
import type { WindowState } from '../../shared/system'
import { getConfig, setConfig } from './config'

const DEFAULT_WIDTH = 1280
const DEFAULT_HEIGHT = 820
const MIN_WIDTH = 940
const MIN_HEIGHT = 600
const DEBOUNCE_MS = 300

let saveTimer: ReturnType<typeof setTimeout> | null = null
let pendingFlush: (() => void) | null = null

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

/** 校验目标窗口矩形在至少一块显示器的可用区内有足够可见面积，且标题栏可被拖拽。 */
function isBoundsVisible(bounds: { x: number; y: number; width: number; height: number }): boolean {
  const displays = screen.getAllDisplays()
  if (displays.length === 0) return false
  const minW = Math.min(120, bounds.width)
  const minH = Math.min(80, bounds.height)
  return displays.some((display) => {
    const wa = display.workArea
    const overlapX = Math.min(bounds.x + bounds.width, wa.x + wa.width) - Math.max(bounds.x, wa.x)
    const overlapY = Math.min(bounds.y + bounds.height, wa.y + wa.height) - Math.max(bounds.y, wa.y)
    const topReachable = bounds.y >= wa.y - 20 && bounds.y < wa.y + wa.height - 24
    return overlapX >= minW && overlapY >= minH && topReachable
  })
}

/** 读取并校验 config.windowState；越界或损坏时安全回落至居中默认尺寸。 */
export function loadWindowState(): WindowState {
  const raw = getConfig().windowState
  const primary = screen.getPrimaryDisplay().workArea
  const maxW = Math.max(MIN_WIDTH, primary.width)
  const maxH = Math.max(MIN_HEIGHT, primary.height)
  const fallback: WindowState = {
    width: Math.min(DEFAULT_WIDTH, maxW),
    height: Math.min(DEFAULT_HEIGHT, maxH)
  }

  if (!raw || typeof raw !== 'object') return fallback
  const saved = raw as Record<string, unknown>
  const width = isFiniteNumber(saved.width) ? clamp(Math.round(saved.width), MIN_WIDTH, maxW) : fallback.width
  const height = isFiniteNumber(saved.height)
    ? clamp(Math.round(saved.height), MIN_HEIGHT, maxH)
    : fallback.height
  const maximized = saved.maximized === true

  if (isFiniteNumber(saved.x) && isFiniteNumber(saved.y)) {
    const candidate = {
      x: Math.round(saved.x),
      y: Math.round(saved.y),
      width: isFiniteNumber(saved.width) ? Math.max(MIN_WIDTH, Math.round(saved.width)) : fallback.width,
      height: isFiniteNumber(saved.height) ? Math.max(MIN_HEIGHT, Math.round(saved.height)) : fallback.height
    }
    if (isBoundsVisible(candidate)) {
      return { x: candidate.x, y: candidate.y, width: candidate.width, height: candidate.height, maximized }
    }
  }

  return { width, height, maximized }
}

/** 取消防抖并立即落盘（退出前或关窗时调用）。 */
export function flushWindowState(): void {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  if (pendingFlush) {
    const fn = pendingFlush
    pendingFlush = null
    fn()
  }
}

/**
 * 监听窗口移动/缩放/最大化状态，300ms 防抖写入 config.windowState（底层走 writeFileAtomic），
 * 并在 close 事件时立即 flush。
 */
export function trackWindowState(win: BrowserWindow, initial: WindowState): void {
  let lastNormalBounds: { x: number; y: number; width: number; height: number } | null =
    isFiniteNumber(initial.x) && isFiniteNumber(initial.y)
      ? { x: initial.x, y: initial.y, width: initial.width, height: initial.height }
      : null
  let isMaximized = initial.maximized === true

  const captureNormalBounds = (): void => {
    if (win.isDestroyed() || win.isMaximized() || win.isMinimized() || win.isFullScreen()) return
    const b = win.getBounds()
    if (b.width >= MIN_WIDTH && b.height >= MIN_HEIGHT) {
      lastNormalBounds = { x: b.x, y: b.y, width: b.width, height: b.height }
    }
  }

  const persistNow = (): void => {
    if (win.isDestroyed()) return
    captureNormalBounds()
    const base = lastNormalBounds ?? win.getNormalBounds()
    const next: WindowState = {
      x: Math.round(base.x),
      y: Math.round(base.y),
      width: Math.max(MIN_WIDTH, Math.round(base.width)),
      height: Math.max(MIN_HEIGHT, Math.round(base.height)),
      maximized: isMaximized
    }
    setConfig({ windowState: next })
  }

  const scheduleSave = (): void => {
    pendingFlush = persistNow
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      const fn = pendingFlush
      pendingFlush = null
      fn?.()
    }, DEBOUNCE_MS)
  }

  win.on('resize', () => {
    captureNormalBounds()
    scheduleSave()
  })
  win.on('move', () => {
    captureNormalBounds()
    scheduleSave()
  })
  win.on('maximize', () => {
    isMaximized = true
    scheduleSave()
  })
  win.on('unmaximize', () => {
    if (!win.isFullScreen()) isMaximized = false
    scheduleSave()
  })
  win.on('close', () => {
    pendingFlush = persistNow
    flushWindowState()
  })
  win.on('closed', () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    if (pendingFlush === persistNow) pendingFlush = null
  })
}
