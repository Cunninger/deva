import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import type { AppCommand } from '../../shared/system'
import { isEn } from '../locale'
import { stepZoom } from './desktop-system'

interface MenuDeps {
  getMainWindow: () => BrowserWindow | null
  showMainWindow: () => void
}

let deps: MenuDeps | null = null

function sendCommand(command: AppCommand, ensureVisible = true): void {
  if (!deps) return
  if (ensureVisible) deps.showMainWindow()
  const win = deps.getMainWindow()
  if (!win || win.isDestroyed()) return
  const emit = (): void => {
    if (!win.isDestroyed()) win.webContents.send('app:command', command)
  }
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', emit)
  } else {
    emit()
  }
}

function buildMenuTemplate(en: boolean): MenuItemConstructorOptions[] {
  const isMac = process.platform === 'darwin'
  const L = en
    ? {
        about: 'About Zephyr',
        prefs: 'Preferences…',
        services: 'Services',
        hide: 'Hide Zephyr',
        hideOthers: 'Hide Others',
        unhide: 'Show All',
        quit: 'Quit Zephyr',
        file: 'File',
        newChat: 'New Chat',
        commandPalette: 'Command Palette…',
        settings: 'Settings…',
        closeWindow: 'Close Window',
        edit: 'Edit',
        undo: 'Undo',
        redo: 'Redo',
        cut: 'Cut',
        copy: 'Copy',
        paste: 'Paste',
        pasteMatch: 'Paste and Match Style',
        delete: 'Delete',
        selectAll: 'Select All',
        view: 'View',
        toggleSidebar: 'Toggle Sidebar',
        zoomIn: 'Zoom In',
        zoomOut: 'Zoom Out',
        zoomReset: 'Reset Zoom',
        fullscreen: 'Toggle Full Screen',
        window: 'Window',
        minimize: 'Minimize',
        zoom: 'Zoom',
        front: 'Bring All to Front'
      }
    : {
        about: '关于 Zephyr',
        prefs: '偏好设置…',
        services: '服务',
        hide: '隐藏 Zephyr',
        hideOthers: '隐藏其他',
        unhide: '显示全部',
        quit: '退出 Zephyr',
        file: '文件',
        newChat: '新建对话',
        commandPalette: '命令面板…',
        settings: '设置…',
        closeWindow: '关闭窗口',
        edit: '编辑',
        undo: '撤销',
        redo: '重做',
        cut: '剪切',
        copy: '复制',
        paste: '粘贴',
        pasteMatch: '粘贴并匹配样式',
        delete: '删除',
        selectAll: '全选',
        view: '视图',
        toggleSidebar: '切换侧边栏',
        zoomIn: '放大',
        zoomOut: '缩小',
        zoomReset: '重置缩放',
        fullscreen: '切换全屏',
        window: '窗口',
        minimize: '最小化',
        zoom: '缩放',
        front: '前置全部窗口'
      }

  const template: MenuItemConstructorOptions[] = []

  if (isMac) {
    template.push({
      label: 'Zephyr',
      submenu: [
        { role: 'about', label: L.about },
        { type: 'separator' },
        {
          label: L.prefs,
          accelerator: 'CmdOrCtrl+,',
          click: () => sendCommand('open-settings')
        },
        { type: 'separator' },
        { role: 'services', label: L.services },
        { type: 'separator' },
        { role: 'hide', label: L.hide },
        { role: 'hideOthers', label: L.hideOthers },
        { role: 'unhide', label: L.unhide },
        { type: 'separator' },
        { role: 'quit', label: L.quit }
      ]
    })
  }

  const fileSubmenu: MenuItemConstructorOptions[] = [
    {
      label: L.newChat,
      accelerator: 'CmdOrCtrl+N',
      click: () => sendCommand('new-chat')
    },
    {
      label: L.commandPalette,
      accelerator: 'CmdOrCtrl+K',
      click: () => sendCommand('open-command-palette')
    }
  ]
  if (!isMac) {
    fileSubmenu.push(
      { type: 'separator' },
      {
        label: L.settings,
        accelerator: 'CmdOrCtrl+,',
        click: () => sendCommand('open-settings')
      }
    )
  }
  fileSubmenu.push({ type: 'separator' }, { role: 'close', label: L.closeWindow })
  if (!isMac) {
    fileSubmenu.push({ type: 'separator' }, { role: 'quit', label: L.quit })
  }

  const editSubmenu: MenuItemConstructorOptions[] = [
    { role: 'undo', label: L.undo },
    { role: 'redo', label: L.redo },
    { type: 'separator' },
    { role: 'cut', label: L.cut },
    { role: 'copy', label: L.copy },
    { role: 'paste', label: L.paste },
    ...(isMac
      ? ([{ role: 'pasteAndMatchStyle', label: L.pasteMatch }] as MenuItemConstructorOptions[])
      : []),
    { role: 'delete', label: L.delete },
    { type: 'separator' },
    { role: 'selectAll', label: L.selectAll }
  ]

  const viewSubmenu: MenuItemConstructorOptions[] = [
    {
      label: L.toggleSidebar,
      accelerator: 'CmdOrCtrl+B',
      click: () => sendCommand('toggle-sidebar')
    },
    { type: 'separator' },
    {
      label: L.zoomIn,
      accelerator: 'CmdOrCtrl+=',
      click: () => {
        stepZoom(deps?.getMainWindow() ?? null, 'in')
        sendCommand('zoom-in', false)
      }
    },
    {
      label: L.zoomOut,
      accelerator: 'CmdOrCtrl+-',
      click: () => {
        stepZoom(deps?.getMainWindow() ?? null, 'out')
        sendCommand('zoom-out', false)
      }
    },
    {
      label: L.zoomReset,
      accelerator: 'CmdOrCtrl+0',
      click: () => {
        stepZoom(deps?.getMainWindow() ?? null, 'reset')
        sendCommand('zoom-reset', false)
      }
    },
    { type: 'separator' },
    { role: 'togglefullscreen', label: L.fullscreen }
  ]

  const windowSubmenu: MenuItemConstructorOptions[] = isMac
    ? [
        { role: 'minimize', label: L.minimize },
        { role: 'zoom', label: L.zoom },
        { type: 'separator' },
        { role: 'front', label: L.front },
        { type: 'separator' },
        { role: 'close', label: L.closeWindow }
      ]
    : [
        { role: 'minimize', label: L.minimize },
        { role: 'close', label: L.closeWindow }
      ]

  template.push(
    { label: L.file, submenu: fileSubmenu },
    { label: L.edit, submenu: editSubmenu },
    { label: L.view, submenu: viewSubmenu },
    { label: L.window, submenu: windowSubmenu }
  )

  return template
}

/** 根据当前界面语言重建应用菜单（可在切换语言后随时调用）。 */
export function refreshAppMenu(): void {
  if (!deps) return
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildMenuTemplate(isEn())))
}

/** 初始化双语原生应用菜单并绑定主窗口。 */
export function initAppMenu(nextDeps: MenuDeps): void {
  deps = nextDeps
  refreshAppMenu()
}
