import { useEffect, useState } from 'react'
import { BellRing } from 'lucide-react'
import { DEFAULT_NOTIFY_PREFS, type NotifyPrefs } from '../../../shared/ops-settings'
import { useToast } from '../components/ToastProvider'
import { useI18n } from '../i18n/i18n'
import { Toggle } from './shell-common'

/**
 * 桌面通知偏好设置页：控制回复完成、等待输入、定时任务桌面提醒与提示音，支持发送测试通知。
 * 远程/IM 通道（飞书/Telegram 等）通知不受桌面开关影响。
 */
export function NotificationsSettings(): React.JSX.Element {
  const { t } = useI18n()
  const toast = useToast()
  const [prefs, setPrefs] = useState<NotifyPrefs>(DEFAULT_NOTIFY_PREFS)
  const [testing, setTesting] = useState(false)

  useEffect(() => {
    let alive = true
    void window.deva?.notifications?.getPrefs?.().then((res) => {
      if (alive && res) setPrefs(res)
    })
    return () => {
      alive = false
    }
  }, [])

  const updatePref = (key: keyof NotifyPrefs): void => {
    const nextVal = !prefs[key]
    setPrefs((prev) => ({ ...prev, [key]: nextVal }))
    void window.deva?.notifications?.setPrefs?.({ [key]: nextVal }).then((saved) => {
      if (saved) setPrefs(saved)
    })
  }

  const onTest = (): void => {
    if (testing) return
    setTesting(true)
    void window.deva?.notifications
      ?.test?.()
      .then((res) => {
        if (res?.ok) {
          toast.show({ variant: 'success', message: t('settings.notifications.testSent') })
        } else if (res && !res.supported) {
          toast.show({ variant: 'error', message: t('settings.notifications.unsupported') })
        } else {
          toast.show({
            variant: 'error',
            message: res?.error || t('settings.notifications.testFailed')
          })
        }
      })
      .finally(() => setTesting(false))
  }

  const rows: Array<{
    key: keyof NotifyPrefs
    label: string
    hint: string
  }> = [
    {
      key: 'replyDone',
      label: t('settings.notifications.replyDone'),
      hint: t('settings.notifications.replyDoneHint')
    },
    {
      key: 'needsInput',
      label: t('settings.notifications.needsInput'),
      hint: t('settings.notifications.needsInputHint')
    },
    {
      key: 'scheduledTasks',
      label: t('settings.notifications.scheduledTasks'),
      hint: t('settings.notifications.scheduledTasksHint')
    },
    {
      key: 'sound',
      label: t('settings.notifications.sound'),
      hint: t('settings.notifications.soundHint')
    }
  ]

  return (
    <>
      <h2 className="dv-settings__heading">{t('settings.notificationsNav')}</h2>
      <p className="dv-settings__sub">{t('settings.notifications.sub')}</p>

      <section className="dv-settings__sec">
        <h3 className="dv-settings__sectitle">{t('settings.notifications.desktopTitle')}</h3>
        <div className="dv-settings__card">
          <div className="cf-set">
            {rows.map((r) => (
              <div key={r.key} className="cf-set__row">
                <div className="cf-set__label" style={{ flex: 1, minWidth: 0 }}>
                  <span>{r.label}</span>
                  <span className="cf-set__hint">{r.hint}</span>
                </div>
                <Toggle on={prefs[r.key]} onChange={() => updatePref(r.key)} />
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="dv-settings__sec">
        <h3 className="dv-settings__sectitle">{t('settings.notifications.testTitle')}</h3>
        <div className="dv-settings__card">
          <div className="cf-set">
            <div className="cf-set__row">
              <div className="cf-set__label" style={{ flex: 1, minWidth: 0 }}>
                <span>{t('settings.notifications.testLabel')}</span>
                <span className="cf-set__hint">{t('settings.notifications.testHint')}</span>
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={testing}
                onClick={onTest}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}
              >
                <BellRing size={13} />
                {t('settings.notifications.testBtn')}
              </button>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
