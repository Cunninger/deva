import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  CheckCircle2,
  Download,
  FolderOpen,
  RefreshCw,
  ShieldAlert,
  Upload,
  XCircle
} from 'lucide-react'
import type {
  DataDirInfo,
  NetworkConfig,
  NetworkProxyMode,
  NetworkTestResult
} from '../../../shared/ops-settings'
import { useDialog } from '../components/DialogProvider'
import { useToast } from '../components/ToastProvider'
import { useI18n } from '../i18n/i18n'
import { Segmented } from './shell-common'

const DEFAULT_TEST_URL = 'https://www.google.com/generate_204'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

/**
 * 网络代理与数据备份设置页：
 * - 代理模式（auto / system / custom / direct）即时生效，支持连通性测速。
 * - 数据目录概览、打开数据/日志目录，以及无密钥 JSON 备份导出/导入。
 */
export function NetworkDataSettings(): React.JSX.Element {
  const { t } = useI18n()
  const toast = useToast()
  const dialog = useDialog()

  const [mode, setMode] = useState<NetworkProxyMode>('auto')
  const [proxyUrl, setProxyUrl] = useState('')
  const [bypass, setBypass] = useState('')
  const [netErr, setNetErr] = useState<string | null>(null)
  const [savingNet, setSavingNet] = useState(false)

  const [testUrl, setTestUrl] = useState(DEFAULT_TEST_URL)
  const [testingNet, setTestingNet] = useState(false)
  const [testResult, setTestResult] = useState<NetworkTestResult | null>(null)

  const [dataInfo, setDataInfo] = useState<DataDirInfo | null>(null)
  const [loadingInfo, setLoadingInfo] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)

  const loadDataInfo = useCallback(async (): Promise<void> => {
    setLoadingInfo(true)
    try {
      const info = await window.deva?.data?.info?.()
      if (info) setDataInfo(info)
    } finally {
      setLoadingInfo(false)
    }
  }, [])

  useEffect(() => {
    let alive = true
    void window.deva?.network?.get?.().then((cfg) => {
      if (!alive || !cfg) return
      setMode(cfg.mode)
      setProxyUrl(cfg.proxyUrl ?? '')
      setBypass(cfg.bypass ?? '')
    })
    void loadDataInfo()
    return () => {
      alive = false
    }
  }, [loadDataInfo])

  const saveNetwork = async (next: NetworkConfig): Promise<boolean> => {
    setSavingNet(true)
    setNetErr(null)
    try {
      const res = await window.deva?.network?.set?.(next)
      if (!res) return false
      if (!res.ok) {
        setNetErr(
          res.error === 'invalid-proxy-url'
            ? t('settings.network.invalidProxyUrl')
            : t('settings.network.invalidMode')
        )
        return false
      }
      setMode(res.config.mode)
      setProxyUrl(res.config.proxyUrl ?? '')
      setBypass(res.config.bypass ?? '')
      toast.show({ variant: 'success', message: t('settings.network.saved') })
      return true
    } finally {
      setSavingNet(false)
    }
  }

  const onSelectMode = (nextMode: NetworkProxyMode): void => {
    setMode(nextMode)
    setNetErr(null)
    if (nextMode !== 'custom') {
      void saveNetwork({
        mode: nextMode,
        ...(proxyUrl.trim() ? { proxyUrl: proxyUrl.trim() } : {}),
        ...(bypass.trim() ? { bypass: bypass.trim() } : {})
      })
    }
  }

  const onSaveCustom = (): void => {
    void saveNetwork({
      mode,
      proxyUrl: proxyUrl.trim(),
      bypass: bypass.trim()
    })
  }

  const onTestNetwork = async (): Promise<void> => {
    if (testingNet) return
    setTestingNet(true)
    setTestResult(null)
    try {
      const res = await window.deva?.network?.test?.(testUrl.trim() || undefined)
      if (res) setTestResult(res)
    } finally {
      setTestingNet(false)
    }
  }

  const onReveal = (target: 'home' | 'logs'): void => {
    void window.deva?.data?.reveal?.(target).then((res) => {
      if (res && !res.ok) {
        toast.show({ variant: 'error', message: res.error || t('settings.data.revealFailed') })
      }
    })
  }

  const onExport = async (): Promise<void> => {
    if (exporting) return
    setExporting(true)
    try {
      const res = await window.deva?.data?.exportBackup?.()
      if (!res || res.canceled) return
      if (res.ok) {
        toast.show({ variant: 'success', message: t('settings.data.exportOk') })
      } else {
        toast.show({ variant: 'error', message: res.error || t('settings.data.exportFailed') })
      }
    } finally {
      setExporting(false)
    }
  }

  const onImport = async (): Promise<void> => {
    if (importing) return
    const ok = await dialog.confirm({
      title: t('settings.data.importConfirmTitle'),
      message: t('settings.data.importConfirmBody'),
      confirmText: t('settings.data.importBtn')
    })
    if (!ok) return
    setImporting(true)
    try {
      const res = await window.deva?.data?.importBackup?.()
      if (!res || res.canceled) return
      if (res.ok) {
        const list = (res.restored ?? []).join(', ')
        toast.show({
          variant: 'success',
          message: list
            ? t('settings.data.importOk').replace('{items}', list)
            : t('settings.data.importEmpty')
        })
        void loadDataInfo()
        const refreshed = await window.deva?.network?.get?.()
        if (refreshed) {
          setMode(refreshed.mode)
          setProxyUrl(refreshed.proxyUrl ?? '')
          setBypass(refreshed.bypass ?? '')
        }
      } else {
        const msg =
          res.error === 'unsupported-version'
            ? t('settings.data.importBadVersion')
            : res.error === 'invalid-file'
              ? t('settings.data.importBadFile')
              : res.message || t('settings.data.importFailed')
        toast.show({ variant: 'error', message: msg })
      }
    } finally {
      setImporting(false)
    }
  }

  const modeHint = t(`settings.network.modeHint.${mode}`)

  return (
    <>
      <h2 className="dv-settings__heading">{t('settings.networkDataNav')}</h2>
      <p className="dv-settings__sub">{t('settings.network.sub')}</p>

      <section className="dv-settings__sec">
        <h3 className="dv-settings__sectitle">{t('settings.network.proxyTitle')}</h3>
        <div className="dv-settings__card">
          <div className="cf-set">
            <div className="cf-set__row">
              <div className="cf-set__label" style={{ flex: 1, minWidth: 0 }}>
                <span>{t('settings.network.mode')}</span>
                <span className="cf-set__hint">{modeHint}</span>
              </div>
              <Segmented
                value={mode}
                onChange={(v) => onSelectMode(v as NetworkProxyMode)}
                options={[
                  { v: 'auto', label: t('settings.network.modes.auto') },
                  { v: 'system', label: t('settings.network.modes.system') },
                  { v: 'custom', label: t('settings.network.modes.custom') },
                  { v: 'direct', label: t('settings.network.modes.direct') }
                ]}
              />
            </div>

            {mode === 'custom' && (
              <>
                <div className="cf-set__row">
                  <div className="cf-set__label" style={{ flexShrink: 0 }}>
                    <span>{t('settings.network.proxyUrl')}</span>
                    <span className="cf-set__hint">{t('settings.network.proxyUrlHint')}</span>
                  </div>
                  <div style={{ marginLeft: 'auto', width: 280, maxWidth: '60%' }}>
                    <input
                      className="input"
                      type="text"
                      value={proxyUrl}
                      placeholder="http://127.0.0.1:7890"
                      onChange={(e) => {
                        setProxyUrl(e.target.value)
                        setNetErr(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') onSaveCustom()
                      }}
                    />
                  </div>
                </div>

                <div className="cf-set__row">
                  <div className="cf-set__label" style={{ flexShrink: 0 }}>
                    <span>{t('settings.network.bypass')}</span>
                    <span className="cf-set__hint">{t('settings.network.bypassHint')}</span>
                  </div>
                  <div style={{ marginLeft: 'auto', width: 280, maxWidth: '60%' }}>
                    <input
                      className="input"
                      type="text"
                      value={bypass}
                      placeholder="localhost,127.0.0.1,.local"
                      onChange={(e) => setBypass(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') onSaveCustom()
                      }}
                    />
                  </div>
                </div>

                <div className="cf-set__row">
                  <div className="cf-set__label" style={{ flex: 1, minWidth: 0 }}>
                    {netErr ? (
                      <span className="cf-set__hint" style={{ color: 'var(--danger, #dc2626)' }}>
                        {netErr}
                      </span>
                    ) : (
                      <span className="cf-set__hint">{t('settings.network.applyHint')}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    disabled={savingNet}
                    onClick={onSaveCustom}
                  >
                    {t('settings.network.saveBtn')}
                  </button>
                </div>
              </>
            )}

            <div className="cf-set__row">
              <div className="cf-set__label" style={{ flex: 1, minWidth: 0 }}>
                <span>{t('settings.network.testTitle')}</span>
                <span className="cf-set__hint">{t('settings.network.testHint')}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <input
                  className="input"
                  type="url"
                  style={{ width: 220 }}
                  value={testUrl}
                  placeholder={DEFAULT_TEST_URL}
                  onChange={(e) => setTestUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void onTestNetwork()
                  }}
                />
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={testingNet}
                  onClick={() => void onTestNetwork()}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}
                >
                  <Activity size={13} />
                  {testingNet ? t('settings.network.testing') : t('settings.network.testBtn')}
                </button>
              </div>
            </div>

            {testResult && (
              <div className="cf-set__row">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12.5,
                    color: testResult.ok ? 'var(--ok, #16a34a)' : 'var(--danger, #dc2626)'
                  }}
                >
                  {testResult.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                  <span>
                    {testResult.ok
                      ? t('settings.network.testOk')
                          .replace('{status}', String(testResult.status ?? 200))
                          .replace('{ms}', String(testResult.latencyMs))
                      : t('settings.network.testFail')
                          .replace('{error}', testResult.error ?? 'Error')
                          .replace('{ms}', String(testResult.latencyMs))}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="dv-settings__sec">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 8
          }}
        >
          <h3 className="dv-settings__sectitle" style={{ margin: 0 }}>
            {t('settings.data.dirTitle')}
          </h3>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={loadingInfo}
            onClick={() => void loadDataInfo()}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            <RefreshCw size={12} />
            {t('settings.data.refresh')}
          </button>
        </div>
        <div className="dv-settings__card">
          <div className="cf-set">
            <div className="cf-set__row">
              <div className="cf-set__label" style={{ flex: 1, minWidth: 0 }}>
                <span>{t('settings.data.homeDir')}</span>
                <span className="cf-set__hint" style={{ wordBreak: 'break-all' }}>
                  {dataInfo
                    ? `${dataInfo.homePath} · ${formatBytes(dataInfo.homeSizeBytes)}`
                    : '—'}
                </span>
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => onReveal('home')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}
              >
                <FolderOpen size={13} />
                {t('settings.data.reveal')}
              </button>
            </div>

            <div className="cf-set__row">
              <div className="cf-set__label" style={{ flex: 1, minWidth: 0 }}>
                <span>{t('settings.data.logsDir')}</span>
                <span className="cf-set__hint" style={{ wordBreak: 'break-all' }}>
                  {dataInfo
                    ? `${dataInfo.logsPath} · ${formatBytes(dataInfo.logsSizeBytes)}`
                    : '—'}
                </span>
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => onReveal('logs')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}
              >
                <FolderOpen size={13} />
                {t('settings.data.reveal')}
              </button>
            </div>

            <div className="cf-set__row">
              <div className="cf-set__label" style={{ flex: 1, minWidth: 0 }}>
                <span>{t('settings.data.summary')}</span>
                <span className="cf-set__hint">
                  {dataInfo
                    ? t('settings.data.summaryValues')
                        .replace('{sessions}', String(dataInfo.sessionCount))
                        .replace('{personas}', String(dataInfo.personaCount))
                        .replace('{skills}', String(dataInfo.skillCount))
                        .replace('{tasks}', String(dataInfo.taskCount))
                    : '—'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="dv-settings__sec">
        <h3 className="dv-settings__sectitle">{t('settings.data.backupTitle')}</h3>
        <div className="dv-settings__card">
          <div className="cf-set">
            <div className="cf-set__row">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  fontSize: 12.5,
                  color: 'var(--fg-muted)'
                }}
              >
                <ShieldAlert size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{t('settings.data.secretsExcludedNote')}</span>
              </div>
            </div>

            <div className="cf-set__row">
              <div className="cf-set__label" style={{ flex: 1, minWidth: 0 }}>
                <span>{t('settings.data.exportLabel')}</span>
                <span className="cf-set__hint">{t('settings.data.exportHint')}</span>
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={exporting}
                onClick={() => void onExport()}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}
              >
                <Download size={13} />
                {t('settings.data.exportBtn')}
              </button>
            </div>

            <div className="cf-set__row">
              <div className="cf-set__label" style={{ flex: 1, minWidth: 0 }}>
                <span>{t('settings.data.importLabel')}</span>
                <span className="cf-set__hint">{t('settings.data.importHint')}</span>
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={importing}
                onClick={() => void onImport()}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}
              >
                <Upload size={13} />
                {t('settings.data.importBtn')}
              </button>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
