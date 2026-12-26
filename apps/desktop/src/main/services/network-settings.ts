import { ipcMain } from 'electron'
import type {
  NetworkConfig,
  NetworkProxyMode,
  NetworkSetResult,
  NetworkTestResult
} from '../../shared/ops-settings'
import { applyNetworkConfig, describeNetError, httpFetch, normalizeProxyUrl } from '../http'
import { isEn } from '../locale'
import { getConfig, setConfig } from './config'

/**
 * 网络与代理设置（config.json 的 `network` 段，经 setConfig -> writeFileAtomic 原子落盘）。
 * 保存后立即调用 applyNetworkConfig() 动态刷新 Chromium 内存分区会话，无需重启应用。
 */

const DEFAULT_TEST_URL = 'https://www.google.com/generate_204'
const TEST_TIMEOUT_MS = 6000
const VALID_MODES = new Set<NetworkProxyMode>(['auto', 'system', 'custom', 'direct'])

export function getNetworkConfig(): NetworkConfig {
  const raw = getConfig().network
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const mode: NetworkProxyMode =
    typeof src.mode === 'string' && VALID_MODES.has(src.mode as NetworkProxyMode)
      ? (src.mode as NetworkProxyMode)
      : 'auto'
  const proxyUrl = typeof src.proxyUrl === 'string' ? src.proxyUrl.trim() : ''
  const bypass = typeof src.bypass === 'string' ? src.bypass.trim() : ''
  return {
    mode,
    ...(proxyUrl ? { proxyUrl } : {}),
    ...(bypass ? { bypass } : {})
  }
}

export async function setNetworkConfig(input: NetworkConfig): Promise<NetworkSetResult> {
  if (!input || typeof input !== 'object' || !VALID_MODES.has(input.mode)) {
    return { ok: false, error: 'invalid-mode' }
  }
  const proxyUrl = typeof input.proxyUrl === 'string' ? input.proxyUrl.trim() : ''
  const bypass = typeof input.bypass === 'string' ? input.bypass.trim() : ''

  if (input.mode === 'custom') {
    if (!proxyUrl || !normalizeProxyUrl(proxyUrl)) {
      return { ok: false, error: 'invalid-proxy-url' }
    }
  } else if (proxyUrl && !normalizeProxyUrl(proxyUrl)) {
    return { ok: false, error: 'invalid-proxy-url' }
  }

  const next: NetworkConfig = {
    mode: input.mode,
    ...(proxyUrl ? { proxyUrl } : {}),
    ...(bypass ? { bypass } : {})
  }
  setConfig({ network: next })
  await applyNetworkConfig()
  return { ok: true, config: next }
}

export async function testNetworkConnection(rawUrl?: string): Promise<NetworkTestResult> {
  const candidate = (rawUrl ?? '').trim() || DEFAULT_TEST_URL
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        ok: false,
        url: candidate,
        latencyMs: 0,
        error: isEn() ? 'Only http:// and https:// URLs are supported' : '仅支持 http:// 或 https:// 地址'
      }
    }
  } catch {
    return {
      ok: false,
      url: candidate,
      latencyMs: 0,
      error: isEn() ? 'Invalid test URL' : '测试地址无效'
    }
  }

  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), TEST_TIMEOUT_MS)
  const start = Date.now()
  try {
    const res = await httpFetch(candidate, { method: 'GET', signal: ac.signal })
    const latencyMs = Date.now() - start
    // 立即丢弃响应体以释放连接池槽位
    try {
      await res.body?.cancel()
    } catch {
      /* ignore */
    }
    const ok = res.status >= 200 && res.status < 400
    return {
      ok,
      url: candidate,
      status: res.status,
      latencyMs,
      ...(!ok ? { error: `HTTP ${res.status}` } : {})
    }
  } catch (e) {
    const latencyMs = Date.now() - start
    const aborted = (e as Error)?.name === 'AbortError' || ac.signal.aborted
    return {
      ok: false,
      url: candidate,
      latencyMs,
      error: aborted
        ? isEn()
          ? `Timed out after ${TEST_TIMEOUT_MS / 1000}s`
          : `连接超时（>${TEST_TIMEOUT_MS / 1000}s）`
        : describeNetError(e)
    }
  } finally {
    clearTimeout(timer)
  }
}

export function registerNetworkIpc(): void {
  ipcMain.handle('network:get', () => getNetworkConfig())
  ipcMain.handle('network:set', (_e, cfg: NetworkConfig) => setNetworkConfig(cfg))
  ipcMain.handle('network:test', (_e, url?: string) => testNetworkConnection(url))
}
