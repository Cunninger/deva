/**
 * 通知、网络代理与数据备份设置：主进程、preload、渲染层共用的协议类型。
 */

export interface NotifyPrefs {
  replyDone: boolean
  needsInput: boolean
  scheduledTasks: boolean
  sound: boolean
}

export const DEFAULT_NOTIFY_PREFS: NotifyPrefs = {
  replyDone: true,
  needsInput: true,
  scheduledTasks: true,
  sound: true
}

export interface NotifyTestResult {
  ok: boolean
  supported: boolean
  error?: string
}

export type NetworkProxyMode = 'auto' | 'system' | 'custom' | 'direct'

export interface NetworkConfig {
  mode: NetworkProxyMode
  proxyUrl?: string
  bypass?: string
}

export type NetworkSetResult =
  | { ok: true; config: NetworkConfig }
  | { ok: false; error: 'invalid-mode' | 'invalid-proxy-url' }

export interface NetworkTestResult {
  ok: boolean
  url: string
  status?: number
  latencyMs: number
  error?: string
}

export interface DataDirInfo {
  homePath: string
  logsPath: string
  homeSizeBytes: number
  logsSizeBytes: number
  sessionCount: number
  personaCount: number
  skillCount: number
  taskCount: number
}

export interface BackupExportResult {
  ok: boolean
  canceled?: boolean
  path?: string
  error?: string
}

export interface BackupImportResult {
  ok: boolean
  canceled?: boolean
  restored?: Array<'config' | 'personas' | 'mcp' | 'memory'>
  error?: 'invalid-file' | 'unsupported-version' | 'write-failed'
  message?: string
}
