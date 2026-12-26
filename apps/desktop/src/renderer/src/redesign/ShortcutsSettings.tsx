import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/i18n'
import { saveSendKeyMode, useSendKeyMode, type SendKeyMode } from '../theme/sendKeyMode'
import { IS_MAC, Segmented } from './shell-common'
import './shortcuts-settings.css'

/**
 * 快捷键设置页：发送键模式、全局唤起快捷键录制器、快捷键速查表。
 * NOTE for integrator: remove temporary `(window.deva as any).system` bridge casts once
 * `swarm/desktop-shell` exposes typed `window.deva.system`.
 */

const PRESET_ACCELERATORS = IS_MAC
  ? ['CommandOrControl+Shift+Space', 'Alt+Space', 'CommandOrControl+Shift+Z']
  : ['CommandOrControl+Shift+Space', 'Alt+Shift+Space', 'CommandOrControl+Shift+Z']

function getSystemBridge(): {
  getGlobalShortcut?: () => Promise<unknown>
  setGlobalShortcut?: (accelerator: string | null) => Promise<unknown>
} | null {
  // Temporary bridge cast until swarm/desktop-shell merges typed window.deva.system
  const sys = (window.deva as any)?.system
  return sys && typeof sys === 'object' ? sys : null
}

function extractAccelerator(res: unknown): string {
  if (typeof res === 'string') return res
  if (res && typeof res === 'object') {
    const obj = res as Record<string, unknown>
    if (typeof obj.accelerator === 'string') return obj.accelerator
    if (typeof obj.shortcut === 'string') return obj.shortcut
  }
  return ''
}

function formatAcceleratorTokens(accel: string): string[] {
  if (!accel) return []
  return accel
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase()
      if (lower === 'commandorcontrol' || lower === 'cmdorctrl') return IS_MAC ? '⌘' : 'Ctrl'
      if (lower === 'command' || lower === 'cmd' || lower === 'super') return IS_MAC ? '⌘' : 'Win'
      if (lower === 'control' || lower === 'ctrl') return IS_MAC ? '⌃' : 'Ctrl'
      if (lower === 'shift') return IS_MAC ? '⇧' : 'Shift'
      if (lower === 'alt' || lower === 'option') return IS_MAC ? '⌥' : 'Alt'
      if (lower === 'space') return 'Space'
      return part.length === 1 ? part.toUpperCase() : part
    })
}

function keyboardEventToAccelerator(e: KeyboardEvent): string | null {
  const key = e.key
  if (key === 'Meta' || key === 'Control' || key === 'Alt' || key === 'Shift') return null
  const mods: string[] = []
  if (e.metaKey || e.ctrlKey) mods.push('CommandOrControl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (mods.length === 0) return null

  let keyPart = ''
  if (e.code === 'Space' || key === ' ') keyPart = 'Space'
  else if (e.code.startsWith('Key') && e.code.length === 4) keyPart = e.code.slice(3).toUpperCase()
  else if (e.code.startsWith('Digit') && e.code.length === 6) keyPart = e.code.slice(5)
  else if (/^F([1-9]|1[0-2])$/.test(key)) keyPart = key
  else if (key.length === 1 && /[A-Za-z0-9]/.test(key)) keyPart = key.toUpperCase()
  else return null

  return [...mods, keyPart].join('+')
}

const MOD = IS_MAC ? '⌘' : 'Ctrl'
const SHIFT = IS_MAC ? '⇧' : 'Shift'
const ENTER = IS_MAC ? '↵' : 'Enter'

export function ShortcutsSettings(): React.JSX.Element {
  const { t } = useI18n()
  const sendKeyMode = useSendKeyMode()
  const [globalShortcut, setGlobalShortcut] = useState('')
  const [recording, setRecording] = useState(false)
  const [bridgeAvailable, setBridgeAvailable] = useState<boolean>(() => {
    const sys = getSystemBridge()
    return Boolean(sys?.getGlobalShortcut && sys?.setGlobalShortcut)
  })
  const [status, setStatus] = useState<{ kind: 'idle' | 'ok' | 'error'; text: string }>({
    kind: 'idle',
    text: ''
  })

  useEffect(() => {
    const sys = getSystemBridge()
    if (!sys?.getGlobalShortcut) {
      setBridgeAvailable(false)
      return
    }
    let alive = true
    void Promise.resolve(sys.getGlobalShortcut())
      .then((res) => {
        if (!alive) return
        setBridgeAvailable(true)
        setGlobalShortcut(extractAccelerator(res))
      })
      .catch(() => {
        if (alive) setStatus({ kind: 'error', text: t('settings.shortcuts.globalError') })
      })
    return () => {
      alive = false
    }
  }, [t])

  const applyGlobalShortcut = async (next: string): Promise<void> => {
    const sys = getSystemBridge()
    if (!sys?.setGlobalShortcut) {
      setBridgeAvailable(false)
      return
    }
    try {
      const res = await sys.setGlobalShortcut(next || null)
      const obj = res && typeof res === 'object' ? (res as Record<string, unknown>) : null
      if (obj && obj.ok === false) {
        const msg = typeof obj.error === 'string' && obj.error ? obj.error : t('settings.shortcuts.globalConflict')
        setStatus({ kind: 'error', text: msg })
        return
      }
      const saved = obj ? extractAccelerator(obj) : next
      setGlobalShortcut(saved || next)
      setStatus({
        kind: 'ok',
        text: next ? t('settings.shortcuts.globalSaved') : t('settings.shortcuts.globalCleared')
      })
    } catch {
      setStatus({ kind: 'error', text: t('settings.shortcuts.globalError') })
    }
  }

  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecording(false)
        return
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        setRecording(false)
        void applyGlobalShortcut('')
        return
      }
      const accel = keyboardEventToAccelerator(e)
      if (!accel) return
      setRecording(false)
      void applyGlobalShortcut(accel)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording])

  const sendKeys = sendKeyMode === 'modEnter' ? [MOD, ENTER] : [ENTER]
  const newlineKeys = sendKeyMode === 'modEnter' ? [ENTER] : [SHIFT, ENTER]

  const referenceGroups: Array<{
    title: string
    rows: Array<{ label: string; keys: string[] }>
  }> = [
    {
      title: t('settings.shortcuts.refGeneral'),
      rows: [
        { label: t('settings.shortcuts.actPalette'), keys: [MOD, 'K'] },
        { label: t('settings.shortcuts.actNewChat'), keys: [MOD, 'N'] },
        { label: t('settings.shortcuts.actSidebar'), keys: [MOD, 'B'] },
        { label: t('settings.shortcuts.actSettings'), keys: [MOD, ','] },
        {
          label: t('settings.shortcuts.actGlobal'),
          keys: globalShortcut ? formatAcceleratorTokens(globalShortcut) : ['—']
        }
      ]
    },
    {
      title: t('settings.shortcuts.refComposer'),
      rows: [
        { label: t('settings.shortcuts.actSend'), keys: sendKeys },
        { label: t('settings.shortcuts.actNewline'), keys: newlineKeys },
        { label: t('settings.shortcuts.actSlash'), keys: ['/'] },
        { label: t('settings.shortcuts.actMention'), keys: ['@'] },
        { label: t('settings.shortcuts.actRewind'), keys: ['Esc', 'Esc'] }
      ]
    },
    {
      title: t('settings.shortcuts.refWindow'),
      rows: [
        { label: t('settings.shortcuts.actZoomIn'), keys: [MOD, '+'] },
        { label: t('settings.shortcuts.actZoomOut'), keys: [MOD, '-'] },
        { label: t('settings.shortcuts.actZoomReset'), keys: [MOD, '0'] },
        { label: t('settings.shortcuts.actCloseWindow'), keys: [MOD, 'W'] }
      ]
    }
  ]

  const globalTokens = formatAcceleratorTokens(globalShortcut)

  return (
    <>
      <h2 className="dv-settings__heading">{t('settings.shortcutsNav')}</h2>
      <p className="dv-settings__sub">{t('settings.shortcuts.sub')}</p>

      <section className="dv-settings__sec">
        <h3 className="dv-settings__sectitle">{t('settings.shortcuts.composerTitle')}</h3>
        <div className="dv-settings__card">
          <div className="cf-set">
            <div className="cf-set__row">
              <div className="cf-set__label">
                <span>{t('settings.shortcuts.sendKeyLabel')}</span>
                <span className="cf-set__hint">
                  {sendKeyMode === 'modEnter'
                    ? t('settings.shortcuts.sendKeyHintMod')
                    : t('settings.shortcuts.sendKeyHintEnter')}
                </span>
              </div>
              <Segmented
                value={sendKeyMode}
                onChange={(v) => saveSendKeyMode(v as SendKeyMode)}
                options={[
                  { v: 'enter', label: 'Enter' },
                  { v: 'modEnter', label: IS_MAC ? '⌘+Enter' : 'Ctrl+Enter' }
                ]}
              />
            </div>
          </div>
        </div>
      </section>

      <section className="dv-settings__sec">
        <h3 className="dv-settings__sectitle">{t('settings.shortcuts.globalTitle')}</h3>
        <div className="dv-settings__card">
          <div className="cf-set">
            <div className="cf-set__row">
              <div className="cf-set__label">
                <span>{t('settings.shortcuts.globalLabel')}</span>
                <span className="cf-set__hint">{t('settings.shortcuts.globalHint')}</span>
              </div>
              <div className="sk-recorder">
                <button
                  type="button"
                  className={`sk-record-btn${recording ? ' is-recording' : ''}`}
                  disabled={!bridgeAvailable}
                  onClick={() => {
                    setStatus({ kind: 'idle', text: '' })
                    setRecording((r) => !r)
                  }}
                >
                  {recording ? (
                    t('settings.shortcuts.recording')
                  ) : globalTokens.length > 0 ? (
                    <span className="sk-kbd-group">
                      {globalTokens.map((k, i) => (
                        <kbd key={`${k}-${i}`} className="sk-kbd">
                          {k}
                        </kbd>
                      ))}
                    </span>
                  ) : (
                    t('settings.shortcuts.recordPlaceholder')
                  )}
                </button>
                {globalShortcut && (
                  <button
                    type="button"
                    className="sk-clear-btn"
                    disabled={!bridgeAvailable}
                    onClick={() => void applyGlobalShortcut('')}
                  >
                    {t('settings.shortcuts.clear')}
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="sk-presets">
            {PRESET_ACCELERATORS.map((acc) => (
              <button
                key={acc}
                type="button"
                className={`sk-preset${globalShortcut === acc ? ' is-active' : ''}`}
                disabled={!bridgeAvailable}
                onClick={() => void applyGlobalShortcut(acc)}
              >
                {formatAcceleratorTokens(acc).join(' ')}
              </button>
            ))}
          </div>
          {!bridgeAvailable ? (
            <div className="sk-status">{t('settings.shortcuts.globalUnavailable')}</div>
          ) : (
            status.kind !== 'idle' && (
              <div className={`sk-status${status.kind === 'error' ? ' is-error' : ' is-ok'}`}>
                {status.text}
              </div>
            )
          )}
        </div>
      </section>

      <section className="dv-settings__sec">
        <h3 className="dv-settings__sectitle">{t('settings.shortcuts.referenceTitle')}</h3>
        <div className="dv-settings__card">
          <table className="sk-table">
            <tbody>
              {referenceGroups.map((group) => (
                <FragmentGroup key={group.title} title={group.title} rows={group.rows} />
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

function FragmentGroup({
  title,
  rows
}: {
  title: string
  rows: Array<{ label: string; keys: string[] }>
}): React.JSX.Element {
  return (
    <>
      <tr className="sk-table__group">
        <th colSpan={2}>{title}</th>
      </tr>
      {rows.map((row) => (
        <tr key={row.label} className="sk-table__row">
          <td>{row.label}</td>
          <td className="sk-table__keys">
            <span className="sk-kbd-group">
              {row.keys.map((k, idx) => (
                <kbd key={`${k}-${idx}`} className="sk-kbd">
                  {k}
                </kbd>
              ))}
            </span>
          </td>
        </tr>
      ))}
    </>
  )
}
