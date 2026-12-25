import { useEffect, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, Globe, ShieldCheck, Sparkles, Trash2 } from 'lucide-react'
import { Select } from '../components/Select'
import { useI18n } from '../i18n/i18n'

/**
 * 通用设置 › 联网搜索配置区：独立模块以遵守 SettingsPane.tsx 的 800 行文件大小上限。
 * - 非敏感配置（provider / searxngUrl）经 window.deva.config.set 原子落盘 config.json。
 * - 各服务商 API 密钥经 window.deva.secrets.set('search:<id>', ...) 加密落盘 secrets.json，明文永不回显。
 */

type SearchProviderId = 'auto' | 'tavily' | 'bocha' | 'serper' | 'brave' | 'searxng'
type KeyedProvider = 'tavily' | 'bocha' | 'serper' | 'brave'

const KEYED_ORDER: readonly KeyedProvider[] = ['tavily', 'bocha', 'serper', 'brave']
const VALID_PROVIDERS = new Set<string>(['auto', 'tavily', 'bocha', 'serper', 'brave', 'searxng'])

function isKeyedProvider(p: SearchProviderId): p is KeyedProvider {
  return p === 'tavily' || p === 'bocha' || p === 'serper' || p === 'brave'
}

function isValidHttpUrl(raw: string): boolean {
  const s = raw.trim()
  if (!s) return false
  try {
    const u = new URL(s)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

function readInitialSearchConfig(): { provider: SearchProviderId; searxngUrl: string } {
  const raw = (window.deva?.config?.getSync?.()?.webSearch ?? {}) as {
    provider?: unknown
    searxngUrl?: unknown
  }
  const provider =
    typeof raw.provider === 'string' && VALID_PROVIDERS.has(raw.provider)
      ? (raw.provider as SearchProviderId)
      : 'auto'
  const searxngUrl = typeof raw.searxngUrl === 'string' ? raw.searxngUrl.trim() : ''
  return { provider, searxngUrl }
}

export function SearchSettings(): React.JSX.Element {
  const { t } = useI18n()
  const init = useMemo(readInitialSearchConfig, [])
  const [provider, setProvider] = useState<SearchProviderId>(init.provider)
  const [searxngUrl, setSearxngUrl] = useState<string>(init.searxngUrl)
  const [configured, setConfigured] = useState<Record<KeyedProvider, boolean>>({
    tavily: false,
    bocha: false,
    serper: false,
    brave: false
  })
  const [secretsAvailable, setSecretsAvailable] = useState(true)
  const [keyDraft, setKeyDraft] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')

  const keyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const urlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveSeqRef = useRef(0)

  useEffect(() => {
    let alive = true
    void (async () => {
      const avail = (await window.deva?.secrets?.available?.()) ?? true
      const entries = await Promise.all(
        KEYED_ORDER.map(async (id) => [id, (await window.deva?.secrets?.has?.(`search:${id}`)) ?? false] as const)
      )
      if (!alive) return
      setSecretsAvailable(avail)
      setConfigured(Object.fromEntries(entries) as Record<KeyedProvider, boolean>)
    })()
    return () => {
      alive = false
      if (keyTimerRef.current) clearTimeout(keyTimerRef.current)
      if (urlTimerRef.current) clearTimeout(urlTimerRef.current)
    }
  }, [])

  const persistConfig = (nextProvider: SearchProviderId, nextUrl: string): void => {
    const trimmedUrl = nextUrl.trim()
    void window.deva?.config?.set?.({
      webSearch: {
        provider: nextProvider,
        ...(trimmedUrl ? { searxngUrl: trimmedUrl } : {})
      }
    })
  }

  const doSaveKey = async (target: KeyedProvider, raw: string): Promise<void> => {
    const val = raw.trim()
    if (!val) return
    const seq = ++saveSeqRef.current
    setSaveState('saving')
    const res = await window.deva?.secrets?.set?.(`search:${target}`, val)
    if (seq !== saveSeqRef.current) return
    if (res?.ok) {
      setConfigured((prev) => ({ ...prev, [target]: true }))
      setSaveState('saved')
    } else {
      if (res && !res.available) setSecretsAvailable(false)
      setSaveState('idle')
    }
  }

  const flushKey = (target: SearchProviderId = provider, draft = keyDraft): void => {
    if (keyTimerRef.current) {
      clearTimeout(keyTimerRef.current)
      keyTimerRef.current = null
    }
    if (isKeyedProvider(target) && draft.trim()) {
      void doSaveKey(target, draft)
    }
  }

  const onPickProvider = (next: SearchProviderId): void => {
    flushKey(provider, keyDraft)
    setProvider(next)
    setKeyDraft('')
    setShowKey(false)
    setSaveState('idle')
    persistConfig(next, searxngUrl)
  }

  const onKeyInput = (value: string): void => {
    setKeyDraft(value)
    setSaveState('idle')
    if (keyTimerRef.current) {
      clearTimeout(keyTimerRef.current)
      keyTimerRef.current = null
    }
    if (!isKeyedProvider(provider) || !value.trim()) return
    const target = provider
    keyTimerRef.current = setTimeout(() => {
      keyTimerRef.current = null
      void doSaveKey(target, value)
    }, 600)
  }

  const onClearKey = async (): Promise<void> => {
    if (!isKeyedProvider(provider)) return
    if (keyTimerRef.current) {
      clearTimeout(keyTimerRef.current)
      keyTimerRef.current = null
    }
    saveSeqRef.current++
    const target = provider
    await window.deva?.secrets?.delete?.(`search:${target}`)
    setConfigured((prev) => ({ ...prev, [target]: false }))
    setKeyDraft('')
    setSaveState('idle')
  }

  const onSearxngUrlChange = (value: string): void => {
    setSearxngUrl(value)
    if (urlTimerRef.current) clearTimeout(urlTimerRef.current)
    urlTimerRef.current = setTimeout(() => {
      urlTimerRef.current = null
      persistConfig(provider, value)
    }, 450)
  }

  const flushSearxngUrl = (): void => {
    if (urlTimerRef.current) {
      clearTimeout(urlTimerRef.current)
      urlTimerRef.current = null
    }
    persistConfig(provider, searxngUrl)
  }

  const providerName = (id: Exclude<SearchProviderId, 'auto'>): string => {
    if (id === 'tavily') return 'Tavily'
    if (id === 'bocha') return t('settings.webSearch.bocha')
    if (id === 'serper') return 'Serper'
    if (id === 'brave') return 'Brave Search'
    return 'SearXNG'
  }

  const autoActiveKey = KEYED_ORDER.find((id) => configured[id])
  const statusHint =
    provider === 'auto'
      ? autoActiveKey
        ? t('settings.webSearch.autoUsingKey').replace('{name}', providerName(autoActiveKey))
        : isValidHttpUrl(searxngUrl)
          ? t('settings.webSearch.autoUsingSearxng')
          : t('settings.webSearch.autoUsingFree')
      : t(`settings.webSearch.${provider}Sub`)

  const dot = (on: boolean): React.JSX.Element => (
    <span
      className="select-dot"
      style={{ background: on ? 'var(--ok, #16a34a)' : 'var(--border-strong, #94a3b8)' }}
    />
  )

  return (
    <div className="cf-set">
      <div className="cf-set__row">
        <div className="cf-set__label" style={{ flex: 1, minWidth: 0 }}>
          <span>{t('settings.webSearch.title')}</span>
          <span className="cf-set__hint">{statusHint}</span>
        </div>
        <div style={{ width: 220, flexShrink: 0 }}>
          <Select<SearchProviderId>
            aria-label={t('settings.webSearch.provider')}
            value={provider}
            onChange={onPickProvider}
            items={[
              {
                value: 'auto',
                label: t('settings.webSearch.auto'),
                sub: t('settings.webSearch.autoSub'),
                lead: (
                  <span className="select-icon">
                    <Sparkles size={13} />
                  </span>
                )
              },
              { separator: true },
              {
                value: 'tavily',
                label: 'Tavily',
                sub: t('settings.webSearch.tavilySub'),
                lead: dot(configured.tavily)
              },
              {
                value: 'bocha',
                label: t('settings.webSearch.bocha'),
                sub: t('settings.webSearch.bochaSub'),
                lead: dot(configured.bocha)
              },
              {
                value: 'serper',
                label: 'Serper',
                sub: t('settings.webSearch.serperSub'),
                lead: dot(configured.serper)
              },
              {
                value: 'brave',
                label: 'Brave Search',
                sub: t('settings.webSearch.braveSub'),
                lead: dot(configured.brave)
              },
              {
                value: 'searxng',
                label: 'SearXNG',
                sub: t('settings.webSearch.searxngSub'),
                lead: (
                  <span className="select-icon">
                    <Globe size={13} />
                  </span>
                )
              }
            ]}
          />
        </div>
      </div>

      {isKeyedProvider(provider) && (
        <div className="cf-set__row">
          <div className="cf-set__label" style={{ flexShrink: 0 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {t('settings.webSearch.apiKey')}
              {saveState === 'saving' ? (
                <span className="key-status">{t('settings.webSearch.keySaving')}</span>
              ) : saveState === 'saved' ? (
                <span className="key-status">
                  <ShieldCheck size={12} />
                  {t('settings.webSearch.keySaved')}
                </span>
              ) : configured[provider] ? (
                <span className="key-status">
                  <ShieldCheck size={12} />
                  {t('settings.webSearch.keyConfigured')}
                </span>
              ) : null}
            </span>
            {!secretsAvailable && (
              <span className="cf-set__hint" style={{ color: 'var(--danger, #dc2626)' }}>
                {t('settings.webSearch.secretsUnavailable')}
              </span>
            )}
          </div>
          <div
            style={{
              marginLeft: 'auto',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              width: 280,
              maxWidth: '60%'
            }}
          >
            <div className="input-affix" style={{ flex: 1 }}>
              <input
                className="input input--affix-r"
                type={showKey ? 'text' : 'password'}
                disabled={!secretsAvailable}
                value={keyDraft}
                placeholder={
                  configured[provider]
                    ? t('settings.webSearch.keyReplacePlaceholder')
                    : t('settings.webSearch.keyPlaceholder').replace('{name}', providerName(provider))
                }
                onChange={(e) => onKeyInput(e.target.value)}
                onBlur={() => flushKey()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') flushKey()
                }}
              />
              <button
                type="button"
                className="input-affix__btn"
                title={showKey ? 'Hide' : 'Show'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setShowKey((v) => !v)}
              >
                {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            {configured[provider] && (
              <button
                type="button"
                className="icon-btn"
                title={t('settings.webSearch.clearKey')}
                aria-label={t('settings.webSearch.clearKey')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void onClearKey()}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>
      )}

      {provider === 'searxng' && (
        <div className="cf-set__row">
          <div className="cf-set__label" style={{ flexShrink: 0 }}>
            <span>{t('settings.webSearch.searxngUrl')}</span>
            {searxngUrl.trim() !== '' && !isValidHttpUrl(searxngUrl) && (
              <span className="cf-set__hint" style={{ color: 'var(--danger, #dc2626)' }}>
                {t('settings.webSearch.searxngUrlInvalid')}
              </span>
            )}
          </div>
          <div style={{ marginLeft: 'auto', width: 280, maxWidth: '60%' }}>
            <input
              className="input"
              type="url"
              value={searxngUrl}
              placeholder={t('settings.webSearch.searxngUrlPlaceholder')}
              onChange={(e) => onSearxngUrlChange(e.target.value)}
              onBlur={flushSearxngUrl}
              onKeyDown={(e) => {
                if (e.key === 'Enter') flushSearxngUrl()
              }}
            />
          </div>
        </div>
      )}
    </div>
  )
}
