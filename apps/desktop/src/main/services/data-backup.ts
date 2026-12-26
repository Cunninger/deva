import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import type {
  BackupExportResult,
  BackupImportResult,
  DataDirInfo
} from '../../shared/ops-settings'
import { applyNetworkConfig } from '../http'
import { isEn } from '../locale'
import { writeFileAtomic } from './atomic-write'
import { listSessions } from './chat-store'
import { getConfig, getDevaHome, setConfig } from './config'
import { listPersonas } from './personas'
import { listTasks } from './tasks'

/**
 * 数据目录信息、打开目录与无密钥配置备份/恢复。
 *
 * 安全铁律：
 *  · 本模块绝不读取、包含、导出或写入 `secrets.json`（及任何 API 密钥/凭据文件）。
 *  · 导出与恢复 `config` 时额外过滤敏感字段名，双保险杜绝密钥意外进入备份包。
 *  · 所有写盘统一走 `writeFileAtomic()`，导入时严格校验文件名防路径穿越。
 */

interface BackupBundleV1 {
  version: 1
  exportedAt: string
  app: string
  config?: Record<string, unknown>
  personas?: Record<string, string>
  mcp?: Record<string, unknown>
  memory?: {
    global?: unknown
    roles?: Record<string, unknown>
  }
}

const SENSITIVE_KEY_RE =
  /^(api[_-]?key|secret|secrets|token|password|credential|credentials|private[_-]?key|access[_-]?key|auth[_-]?header)$/i

const SAFE_MD_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\.md$/
const SAFE_JSON_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\.json$/
const MAX_DIR_ENTRIES = 8000
const MAX_DIR_DEPTH = 10

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function stripSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSensitive)
  if (!isPlainObject(value)) return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(k)) continue
    out[k] = stripSensitive(v)
  }
  return out
}

function getLogsPath(): string {
  try {
    const p = app.getPath('logs')
    if (p) return p
  } catch {
    /* ignore */
  }
  return join(app.getPath('userData'), 'logs')
}

function approxDirSize(root: string): number {
  if (!existsSync(root)) return 0
  let total = 0
  let seen = 0
  const walk = (dir: string, depth: number): void => {
    if (depth > MAX_DIR_DEPTH || seen >= MAX_DIR_ENTRIES) return
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const name of entries) {
      if (seen >= MAX_DIR_ENTRIES) return
      seen++
      const full = join(dir, name)
      try {
        const st = lstatSync(full)
        if (st.isSymbolicLink()) continue
        if (st.isDirectory()) walk(full, depth + 1)
        else if (st.isFile()) total += st.size
      } catch {
        /* 跳过不可读条目 */
      }
    }
  }
  walk(root, 0)
  return total
}

function countSkills(homePath: string): number {
  const dir = join(homePath, 'skills')
  if (!existsSync(dir)) return 0
  try {
    return readdirSync(dir).filter((name) => {
      if (name.startsWith('.')) return false
      try {
        return lstatSync(join(dir, name)).isDirectory()
      } catch {
        return false
      }
    }).length
  } catch {
    return 0
  }
}

export function getDataDirInfo(): DataDirInfo {
  const homePath = getDevaHome()
  const logsPath = getLogsPath()
  const safeCount = (fn: () => number): number => {
    try {
      return fn()
    } catch {
      return 0
    }
  }
  return {
    homePath,
    logsPath,
    homeSizeBytes: approxDirSize(homePath),
    logsSizeBytes: approxDirSize(logsPath),
    sessionCount: safeCount(() => listSessions().length),
    personaCount: safeCount(() => listPersonas(false).length),
    skillCount: safeCount(() => countSkills(homePath)),
    taskCount: safeCount(() => listTasks().length)
  }
}

async function revealDir(target: 'home' | 'logs'): Promise<{ ok: boolean; error?: string }> {
  const dir = target === 'logs' ? getLogsPath() : getDevaHome()
  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  } catch {
    /* 若无法创建则直接尝试打开 */
  }
  if (existsSync(dir)) {
    const err = await shell.openPath(dir)
    if (err) return { ok: false, error: err }
    return { ok: true }
  }
  try {
    shell.showItemInFolder(dir)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: (e as Error)?.message ?? String(e) }
  }
}

function readJsonFileIfExists(file: string): unknown | undefined {
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

function collectPersonas(homePath: string): Record<string, string> {
  const dir = join(homePath, 'personas')
  const out: Record<string, string> = {}
  if (!existsSync(dir)) return out
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return out
  }
  for (const name of entries) {
    if (!SAFE_MD_FILE_RE.test(name) || name === '.' || name === '..') continue
    try {
      out[name] = readFileSync(join(dir, name), 'utf8')
    } catch {
      /* 跳过不可读角色文件 */
    }
  }
  return out
}

function collectMemory(homePath: string): { global?: unknown; roles?: Record<string, unknown> } {
  const out: { global?: unknown; roles?: Record<string, unknown> } = {}
  const globalMem = readJsonFileIfExists(join(homePath, 'memory.json'))
  if (globalMem !== undefined) out.global = globalMem

  const roleMemDir = join(homePath, 'personas', 'memory')
  if (existsSync(roleMemDir)) {
    const roles: Record<string, unknown> = {}
    try {
      for (const name of readdirSync(roleMemDir)) {
        if (!SAFE_JSON_FILE_RE.test(name)) continue
        const parsed = readJsonFileIfExists(join(roleMemDir, name))
        if (parsed !== undefined) roles[name] = parsed
      }
    } catch {
      /* ignore */
    }
    if (Object.keys(roles).length > 0) out.roles = roles
  }
  return out
}

function buildBackupBundle(): BackupBundleV1 {
  const homePath = getDevaHome()
  // 显式按白名单收集非敏感项；绝不读取 secrets.json。
  const config = stripSensitive(getConfig()) as Record<string, unknown>
  const personas = collectPersonas(homePath)
  const mcpRaw = readJsonFileIfExists(join(homePath, 'mcp.json'))
  const memory = collectMemory(homePath)

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    app: 'Zephyr',
    config,
    personas,
    ...(isPlainObject(mcpRaw) ? { mcp: mcpRaw } : {}),
    memory
  }
}

function defaultBackupFilename(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `zephyr-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`
}

async function exportBackup(getWindow: () => BrowserWindow | null): Promise<BackupExportResult> {
  const en = isEn()
  const win = getWindow()
  const dialogOpts: Electron.SaveDialogOptions = {
    title: en ? 'Export backup (secrets excluded)' : '导出备份（不含密钥）',
    defaultPath: defaultBackupFilename(),
    filters: [{ name: 'JSON', extensions: ['json'] }]
  }
  const picked = win ? await dialog.showSaveDialog(win, dialogOpts) : await dialog.showSaveDialog(dialogOpts)
  if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }

  try {
    const bundle = buildBackupBundle()
    writeFileAtomic(picked.filePath, JSON.stringify(bundle, null, 2))
    return { ok: true, path: picked.filePath }
  } catch (e) {
    return { ok: false, error: (e as Error)?.message ?? String(e) }
  }
}

function restorePersonas(homePath: string, raw: unknown): boolean {
  if (!isPlainObject(raw)) return false
  const dir = join(homePath, 'personas')
  let wrote = false
  for (const [name, content] of Object.entries(raw)) {
    if (!SAFE_MD_FILE_RE.test(name) || typeof content !== 'string') continue
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileAtomic(join(dir, name), content)
    wrote = true
  }
  return wrote
}

function restoreMemory(homePath: string, raw: unknown): boolean {
  if (!isPlainObject(raw)) return false
  let wrote = false
  if ('global' in raw && raw.global !== undefined) {
    writeFileAtomic(join(homePath, 'memory.json'), JSON.stringify(raw.global, null, 2))
    wrote = true
  }
  if ('roles' in raw && isPlainObject(raw.roles)) {
    const roleDir = join(homePath, 'personas', 'memory')
    for (const [name, data] of Object.entries(raw.roles)) {
      if (!SAFE_JSON_FILE_RE.test(name) || data === undefined) continue
      if (!existsSync(roleDir)) mkdirSync(roleDir, { recursive: true })
      writeFileAtomic(join(roleDir, name), JSON.stringify(data, null, 2))
      wrote = true
    }
  }
  return wrote
}

async function importBackup(getWindow: () => BrowserWindow | null): Promise<BackupImportResult> {
  const en = isEn()
  const win = getWindow()
  const dialogOpts: Electron.OpenDialogOptions = {
    title: en ? 'Import backup' : '导入备份',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  }
  const picked = win ? await dialog.showOpenDialog(win, dialogOpts) : await dialog.showOpenDialog(dialogOpts)
  if (picked.canceled || picked.filePaths.length === 0) return { ok: false, canceled: true }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(picked.filePaths[0], 'utf8'))
  } catch (e) {
    return { ok: false, error: 'invalid-file', message: (e as Error)?.message ?? String(e) }
  }
  if (!isPlainObject(parsed)) return { ok: false, error: 'invalid-file' }
  if (parsed.version !== 1) return { ok: false, error: 'unsupported-version' }

  const homePath = getDevaHome()
  const restored: Array<'config' | 'personas' | 'mcp' | 'memory'> = []
  try {
    if (isPlainObject(parsed.config)) {
      const sanitized = stripSensitive(parsed.config) as Record<string, unknown>
      setConfig(sanitized)
      restored.push('config')
      if ('network' in sanitized) {
        await applyNetworkConfig()
      }
    }
    if (restorePersonas(homePath, parsed.personas)) restored.push('personas')
    if (isPlainObject(parsed.mcp)) {
      writeFileAtomic(join(homePath, 'mcp.json'), JSON.stringify(parsed.mcp, null, 2))
      restored.push('mcp')
    }
    if (restoreMemory(homePath, parsed.memory)) restored.push('memory')
    return { ok: true, restored }
  } catch (e) {
    return { ok: false, error: 'write-failed', message: (e as Error)?.message ?? String(e) }
  }
}

export function registerDataBackupIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('data:info', () => getDataDirInfo())
  ipcMain.handle('data:reveal', (_e, target: 'home' | 'logs') =>
    revealDir(target === 'logs' ? 'logs' : 'home')
  )
  ipcMain.handle('data:export-backup', () => exportBackup(getWindow))
  ipcMain.handle('data:import-backup', () => importBackup(getWindow))
}
