import { app, globalShortcut, ipcMain, type BrowserWindow } from 'electron'
import {
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  UI_ZOOM_STEP,
  type GlobalShortcutStatus,
  type LoginItemStatus,
  type ZoomAction
} from '../../shared/system'
import { getConfig, setConfig } from './config'

let registeredAccelerator = ''
let lastShortcutError = ''
let getMainWindowRef: () => BrowserWindow | null = () => null
let showMainWindowRef: () => void = () => {}

function isLoginItemPlatformSupported(): boolean {
  return process.platform === 'darwin' || process.platform === 'win32'
}

export function clampZoom(value: number): number {
  const clamped = Math.min(UI_ZOOM_MAX, Math.max(UI_ZOOM_MIN, value))
  return Math.round(clamped * 100) / 100
}

export function getSavedZoom(): number {
  const raw = getConfig().uiZoom
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1
  return clampZoom(raw)
}

/** 将已保存的界面缩放系数应用到指定窗口。 */
export function applySavedZoom(win: BrowserWindow | null): number {
  const factor = getSavedZoom()
  if (win && !win.isDestroyed()) {
    win.webContents.setZoomFactor(factor)
  }
  return factor
}

/** 调整或读取界面缩放系数（限制在 0.8–1.5，写盘走 config.setConfig / writeFileAtomic）。 */
export function stepZoom(win: BrowserWindow | null, action: ZoomAction): number {
  const current =
    win && !win.isDestroyed() ? clampZoom(win.webContents.getZoomFactor()) : getSavedZoom()
  if (action === 'get') return current

  let next = current
  if (action === 'in') next = clampZoom(current + UI_ZOOM_STEP)
  else if (action === 'out') next = clampZoom(current - UI_ZOOM_STEP)
  else if (action === 'reset') next = 1

  if (win && !win.isDestroyed()) {
    win.webContents.setZoomFactor(next)
  }
  setConfig({ uiZoom: next })
  return next
}

function getLoginItemStatus(): LoginItemStatus {
  const supported = isLoginItemPlatformSupported()
  const packaged = app.isPackaged
  if (packaged && supported) {
    try {
      const settings = app.getLoginItemSettings()
      return { openAtLogin: Boolean(settings.openAtLogin), supported, packaged }
    } catch {
      /* 读取系统状态失败时回落 config 记录 */
    }
  }
  return { openAtLogin: getConfig().launchAtLogin === true, supported, packaged }
}

function setLoginItem(openAtLogin: boolean): LoginItemStatus {
  const next = Boolean(openAtLogin)
  const supported = isLoginItemPlatformSupported()
  const packaged = app.isPackaged
  // 始终持久化用户意图（底层走 writeFileAtomic），非打包态不触碰系统登录项。
  setConfig({ launchAtLogin: next })
  if (!packaged || !supported) {
    return { ok: true, openAtLogin: next, supported, packaged }
  }
  try {
    app.setLoginItemSettings({ openAtLogin: next })
    return { ok: true, openAtLogin: next, supported, packaged }
  } catch {
    return { ok: false, openAtLogin: getLoginItemStatus().openAtLogin, supported, packaged }
  }
}

function toggleMainWindowFromShortcut(): void {
  const win = getMainWindowRef()
  if (win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused()) {
    win.hide()
    return
  }
  showMainWindowRef()
}

function getGlobalShortcutStatus(): GlobalShortcutStatus {
  const raw = getConfig().globalShortcut
  const accelerator = typeof raw === 'string' ? raw.trim() : ''
  const active =
    accelerator.length > 0 &&
    accelerator === registeredAccelerator &&
    globalShortcut.isRegistered(accelerator)
  return lastShortcutError
    ? { accelerator, active, error: lastShortcutError }
    : { accelerator, active }
}

function registerShortcutAccelerator(accelerator: string): boolean {
  try {
    const ok = globalShortcut.register(accelerator, toggleMainWindowFromShortcut)
    return ok && globalShortcut.isRegistered(accelerator)
  } catch {
    return false
  }
}

function setGlobalShortcut(input: string | null | undefined): GlobalShortcutStatus {
  const next = typeof input === 'string' ? input.trim() : ''
  const prev = registeredAccelerator

  if (!next) {
    if (prev) {
      try {
        globalShortcut.unregister(prev)
      } catch {
        /* 忽略注销异常 */
      }
      registeredAccelerator = ''
    }
    lastShortcutError = ''
    setConfig({ globalShortcut: undefined })
    return { ok: true, accelerator: '', active: false }
  }

  if (next === prev && globalShortcut.isRegistered(next)) {
    lastShortcutError = ''
    setConfig({ globalShortcut: next })
    return { ok: true, accelerator: next, active: true }
  }

  if (prev) {
    try {
      globalShortcut.unregister(prev)
    } catch {
      /* 忽略注销异常 */
    }
    registeredAccelerator = ''
  }

  const ok = registerShortcutAccelerator(next)
  if (!ok) {
    const error = 'Global shortcut registration failed (invalid syntax or already in use)'
    lastShortcutError = error
    // 注册失败时尽量恢复原有可用快捷键
    if (prev && registerShortcutAccelerator(prev)) {
      registeredAccelerator = prev
      return { ok: false, accelerator: prev, active: true, error }
    }
    return { ok: false, accelerator: next, active: false, error }
  }

  registeredAccelerator = next
  lastShortcutError = ''
  setConfig({ globalShortcut: next })
  return { ok: true, accelerator: next, active: true }
}

/** 退出前注销本模块注册的全局快捷键。 */
export function unregisterDesktopShortcuts(): void {
  if (!registeredAccelerator) return
  try {
    globalShortcut.unregister(registeredAccelerator)
  } catch {
    /* 忽略注销异常 */
  }
  registeredAccelerator = ''
}

/** 注册系统外壳 IPC（登录自启、全局快捷键、界面缩放）并恢复已保存的全局快捷键。 */
export function registerDesktopSystemIpc(
  getMainWindow: () => BrowserWindow | null,
  showMainWindow: () => void
): void {
  getMainWindowRef = getMainWindow
  showMainWindowRef = showMainWindow

  const savedShortcut = getConfig().globalShortcut
  if (typeof savedShortcut === 'string' && savedShortcut.trim().length > 0) {
    const acc = savedShortcut.trim()
    if (registerShortcutAccelerator(acc)) {
      registeredAccelerator = acc
      lastShortcutError = ''
    } else {
      lastShortcutError = 'Global shortcut registration failed (invalid syntax or already in use)'
      console.warn(`[desktop-system] 全局快捷键注册失败：${acc}`)
    }
  }

  ipcMain.handle('system:get-login-item', () => getLoginItemStatus())
  ipcMain.handle('system:set-login-item', (_e, openAtLogin: boolean) => setLoginItem(openAtLogin))
  ipcMain.handle('system:get-global-shortcut', () => getGlobalShortcutStatus())
  ipcMain.handle('system:set-global-shortcut', (_e, accelerator: string | null) =>
    setGlobalShortcut(accelerator)
  )
  ipcMain.handle('system:zoom', (_e, action: ZoomAction) => {
    const valid: ZoomAction =
      action === 'in' || action === 'out' || action === 'reset' || action === 'get' ? action : 'get'
    return stepZoom(getMainWindowRef(), valid)
  })
}
