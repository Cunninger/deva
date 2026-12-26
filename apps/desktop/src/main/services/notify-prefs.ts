import { Notification, ipcMain } from 'electron'
import { DEFAULT_NOTIFY_PREFS, type NotifyPrefs, type NotifyTestResult } from '../../shared/ops-settings'
import { isEn } from '../locale'
import { getConfig, setConfig } from './config'

/**
 * 桌面通知偏好存储（config.json 的 `notifications` 段，经 setConfig -> writeFileAtomic 原子落盘）。
 * 默认全部开启。注意：远程/IM 通道的 publishAppNotice 不受此开关影响。
 */

// Windows 上通知对象被回收后事件不再触发：持有引用直到关闭。
const liveTest = new Set<Notification>()

function normalizePrefs(raw: unknown): NotifyPrefs {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    replyDone: typeof src.replyDone === 'boolean' ? src.replyDone : DEFAULT_NOTIFY_PREFS.replyDone,
    needsInput: typeof src.needsInput === 'boolean' ? src.needsInput : DEFAULT_NOTIFY_PREFS.needsInput,
    scheduledTasks:
      typeof src.scheduledTasks === 'boolean' ? src.scheduledTasks : DEFAULT_NOTIFY_PREFS.scheduledTasks,
    sound: typeof src.sound === 'boolean' ? src.sound : DEFAULT_NOTIFY_PREFS.sound
  }
}

export function getNotifyPrefs(): NotifyPrefs {
  return normalizePrefs(getConfig().notifications)
}

export function setNotifyPrefs(patch: Partial<NotifyPrefs>): NotifyPrefs {
  const current = getNotifyPrefs()
  const safePatch = patch && typeof patch === 'object' ? patch : {}
  const next: NotifyPrefs = {
    replyDone: typeof safePatch.replyDone === 'boolean' ? safePatch.replyDone : current.replyDone,
    needsInput: typeof safePatch.needsInput === 'boolean' ? safePatch.needsInput : current.needsInput,
    scheduledTasks:
      typeof safePatch.scheduledTasks === 'boolean' ? safePatch.scheduledTasks : current.scheduledTasks,
    sound: typeof safePatch.sound === 'boolean' ? safePatch.sound : current.sound
  }
  setConfig({ notifications: next })
  return next
}

function sendTestNotification(): NotifyTestResult {
  try {
    if (!Notification.isSupported()) {
      return { ok: false, supported: false }
    }
    const prefs = getNotifyPrefs()
    const en = isEn()
    const n = new Notification({
      title: 'Zephyr',
      body: en ? 'Test notification — desktop alerts are working.' : '测试通知：桌面提醒工作正常。',
      silent: !prefs.sound
    })
    liveTest.add(n)
    n.on('close', () => liveTest.delete(n))
    n.on('click', () => liveTest.delete(n))
    n.show()
    return { ok: true, supported: true }
  } catch (e) {
    return { ok: false, supported: true, error: (e as Error)?.message ?? String(e) }
  }
}

export function registerNotificationsIpc(): void {
  ipcMain.handle('notifications:get-prefs', () => getNotifyPrefs())
  ipcMain.handle('notifications:set-prefs', (_e, patch: Partial<NotifyPrefs>) => setNotifyPrefs(patch))
  ipcMain.handle('notifications:test', () => sendTestNotification())
}
