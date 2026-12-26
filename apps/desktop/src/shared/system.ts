/** 桌面系统外壳（窗口状态、开机自启、全局快捷键、界面缩放、菜单命令）主进程/preload/渲染层共用类型。 */

export const UI_ZOOM_MIN = 0.8
export const UI_ZOOM_MAX = 1.5
export const UI_ZOOM_STEP = 0.1

export interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  maximized?: boolean
}

export interface LoginItemStatus {
  openAtLogin: boolean
  supported: boolean
  packaged: boolean
  ok?: boolean
}

export interface GlobalShortcutStatus {
  ok?: boolean
  accelerator: string
  active: boolean
  error?: string
}

export type ZoomAction = 'in' | 'out' | 'reset' | 'get'

export type AppCommand =
  | 'new-chat'
  | 'open-settings'
  | 'open-command-palette'
  | 'toggle-sidebar'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
