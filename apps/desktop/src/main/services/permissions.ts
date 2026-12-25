/**
 * 分级权限闸门（主进程）：
 * - 三级模式：ask（逐次确认）/ acceptEdits（自动接受已挂载工作区内编辑与内部记忆维护，默认）/ auto（全自动）。
 * - 作用域：会话级覆盖（StoredSession.permMode）→ 未单独设定的成员子会话继承主对话 → 全局默认（config.json 的 defaultPermMode）。
 * - 会话级内存记住：非命令工具按工具名（跨工作区写入单独记键），run_command 按逐段校验的安全命令前缀记住；删会话或重启清空。
 */
import { isPermMode, type PermDecision, type PermMode, type PermissionResponse } from '../../shared/chat-protocol'
import { getConfig } from './config'
import { getSession } from './chat-store'
import { isWithinDir } from './fs-guard'
import { deriveCommandPrefix, splitShellSegments } from './perm-command'
import { baseDir } from './role-home'
import { EDIT_TOOLS, isBuiltinTool } from './tool-catalog'
import { isMcpTool, toolCategory, writeTargetPath, type ToolContext } from './tools'
import { type PermWaitVerdict, emit, genId, notifyPending, pendingPerm, timedWait } from './chat-state'

export { deriveCommandPrefix, splitShellSegments }
export const DEFAULT_PERM_MODE: PermMode = 'acceptEdits'

const INTERNAL_MEMORY_WRITE_TOOLS = new Set(['memory_write', 'memory_delete'])
const sessionAllow = new Map<string, Set<string>>()
const sessionAllowExec = new Map<string, Set<string>>()

export function isPermDecision(v: unknown): v is PermDecision {
  return v === 'allow' || v === 'always' || v === 'deny'
}

/** 读取全局默认权限模式（config.json 的 defaultPermMode，未设置或非法时回落 acceptEdits）。 */
export function resolveDefaultPermMode(): PermMode {
  try {
    const raw = getConfig().defaultPermMode
    return isPermMode(raw) ? raw : DEFAULT_PERM_MODE
  } catch {
    return DEFAULT_PERM_MODE
  }
}

/** 解析某会话当前生效的权限模式：会话覆盖 → 未显式设定的成员子会话继承主对话 → 全局默认。 */
export function resolveEffectivePermMode(sessionId: string, visited = new Set<string>()): PermMode {
  if (!sessionId || visited.has(sessionId)) return resolveDefaultPermMode()
  visited.add(sessionId)
  const s = getSession(sessionId)
  if (!s) return resolveDefaultPermMode()
  if (s.parentId) {
    const main = getSession(s.parentId)
    const ref = main?.members?.find((m) => m.sessionId === sessionId)
    if (ref?.permSet && isPermMode(s.permMode)) return s.permMode
    if (main) return resolveEffectivePermMode(s.parentId, visited)
  }
  return isPermMode(s.permMode) ? s.permMode : resolveDefaultPermMode()
}

function isExecAllowedInSession(sessionId: string, args: unknown): boolean {
  const prefixes = sessionAllowExec.get(sessionId)
  if (!prefixes || prefixes.size === 0) return false
  const cmd = typeof (args as { command?: unknown } | null)?.command === 'string'
    ? (args as { command: string }).command
    : ''
  const segments = splitShellSegments(cmd)
  if (!segments || segments.length === 0) return false
  return segments.every((seg) => {
    const p = deriveCommandPrefix(seg)
    return p !== null && prefixes.has(p)
  })
}

export interface PermissionTargetInfo {
  summary: string
  detail?: string
  target?: string
  inWorkspace: boolean
  outsideWorkspace: boolean
}

const clipLine = (s: string, max = 96): string => {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

/** 提取工具调用的可读摘要、目标路径/命令详情与工作区边界标记（供闸门、通知与远程卡片共用）。 */
export function describePermissionTarget(
  toolName: string,
  args: unknown,
  ctx: Pick<ToolContext, 'workspaceRoot' | 'homeDir'>
): PermissionTargetInfo {
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
  if (EDIT_TOOLS.has(toolName)) {
    const wt = writeTargetPath(toolName, args, baseDir(ctx as ToolContext))
    const inWorkspace = wt ? isWithinDir(wt.abs, ctx.workspaceRoot) : false
    const verb = toolName === 'write_file' ? '写入文件' : '编辑文件'
    const shown = wt?.abs ?? (typeof a.path === 'string' ? a.path.trim() : '')
    return {
      summary: shown ? `${verb} ${clipLine(shown, 80)}` : verb,
      ...(shown ? { detail: shown, target: shown } : {}),
      inWorkspace,
      outsideWorkspace: !inWorkspace
    }
  }
  if (toolName === 'run_command') {
    const cmd = typeof a.command === 'string' ? a.command.trim() : ''
    const desc = typeof a.description === 'string' ? a.description.trim() : ''
    return {
      summary: desc ? `执行命令：${clipLine(desc, 72)}` : cmd ? `执行命令 ${clipLine(cmd, 72)}` : '执行命令',
      ...(cmd ? { detail: cmd, target: cmd } : {}),
      inWorkspace: false,
      outsideWorkspace: false
    }
  }
  if (toolName === 'browser') {
    const act = typeof a.action === 'string' ? a.action.trim() : ''
    const url = typeof a.url === 'string' ? a.url.trim() : ''
    const tag = [act, url].filter(Boolean).join(' ')
    return {
      summary: tag ? `浏览器操作 ${clipLine(tag, 72)}` : '浏览器操作',
      ...(tag ? { detail: tag, target: url || act } : {}),
      inWorkspace: false,
      outsideWorkspace: false
    }
  }
  if (toolName === 'memory_write' || toolName === 'memory_delete') {
    const label = toolName === 'memory_write' ? '写入记忆' : '删除记忆'
    const title = typeof a.title === 'string' ? a.title.trim() : typeof a.id === 'string' ? a.id.trim() : ''
    return { summary: title ? `${label}：${clipLine(title, 60)}` : label, inWorkspace: true, outsideWorkspace: false }
  }
  if (toolName === 'create_skill' || toolName === 'create_mcp') {
    const label = toolName === 'create_skill' ? '创建技能' : '配置 MCP 服务'
    const name = typeof a.name === 'string' ? a.name.trim() : ''
    return {
      summary: name ? `${label}：${clipLine(name, 60)}` : label,
      ...(name ? { target: name } : {}),
      inWorkspace: false,
      outsideWorkspace: false
    }
  }
  return { summary: `调用工具 ${toolName}`, inWorkspace: false, outsideWorkspace: false }
}

export interface GateEvaluation extends PermissionTargetInfo {
  decision: 'allow' | 'ask'
  mode: PermMode
}

/** 判定一次交互式工具调用直接放行还是挂起询问。 */
export function evaluateToolPermission(opts: {
  sessionId: string
  toolName: string
  args: unknown
  ctx: Pick<ToolContext, 'workspaceRoot' | 'homeDir'>
  offeredTools?: ReadonlySet<string>
}): GateEvaluation {
  const { sessionId, toolName, args, ctx, offeredTools } = opts
  const info = describePermissionTarget(toolName, args, ctx)
  const mode = resolveEffectivePermMode(sessionId)
  const knownExternal = offeredTools ? offeredTools.has(toolName) : isMcpTool(toolName)
  if (!isBuiltinTool(toolName) && !knownExternal) {
    return { ...info, decision: 'allow', mode }
  }
  const cat = toolCategory(toolName)
  if (cat === 'read' || mode === 'auto') return { ...info, decision: 'allow', mode }
  if (INTERNAL_MEMORY_WRITE_TOOLS.has(toolName)) {
    const ok = mode === 'acceptEdits' || (sessionAllow.get(sessionId)?.has(toolName) ?? false)
    return { ...info, decision: ok ? 'allow' : 'ask', mode }
  }
  if (cat === 'edit') {
    const key = info.inWorkspace ? toolName : `edit_outside:${toolName}`
    const ok = (sessionAllow.get(sessionId)?.has(key) ?? false) || (mode === 'acceptEdits' && info.inWorkspace)
    return { ...info, decision: ok ? 'allow' : 'ask', mode }
  }
  if (toolName === 'run_command') {
    return { ...info, decision: isExecAllowedInSession(sessionId, args) ? 'allow' : 'ask', mode }
  }
  return { ...info, decision: sessionAllow.get(sessionId)?.has(toolName) ? 'allow' : 'ask', mode }
}

/** 记录一次「本会话始终允许」授权（仅存当前进程内存，不跨会话、不落盘）。 */
export function rememberSessionPermission(
  sessionId: string,
  toolName: string,
  args: unknown,
  inWorkspace: boolean
): void {
  if (!sessionId) return
  if (toolName === 'run_command') {
    const cmd = typeof (args as { command?: unknown } | null)?.command === 'string'
      ? (args as { command: string }).command
      : ''
    const segments = splitShellSegments(cmd)
    if (!segments || segments.length === 0) return
    const prefixes = segments.map(deriveCommandPrefix)
    if (prefixes.some((p) => p === null)) return
    let set = sessionAllowExec.get(sessionId)
    if (!set) sessionAllowExec.set(sessionId, (set = new Set()))
    for (const p of prefixes) if (p) set.add(p)
    return
  }
  const key = EDIT_TOOLS.has(toolName) && !inWorkspace ? `edit_outside:${toolName}` : toolName
  let set = sessionAllow.get(sessionId)
  if (!set) sessionAllow.set(sessionId, (set = new Set()))
  set.add(key)
}

/** 清空某会话的全部内存临时授权并解开其未决权限请求（删除对话时调用）。 */
export function clearSessionPermissions(sessionId: string): void {
  sessionAllow.delete(sessionId)
  sessionAllowExec.delete(sessionId)
  for (const [key, p] of pendingPerm) {
    if (p.sessionId !== sessionId) continue
    pendingPerm.delete(key)
    p.dispose?.()
    p.resolve('cancel')
  }
}

/** 暂停当前工具步骤等待用户授权；绑定 AbortSignal 确保主轮中止或后台子智能体单独停止时即刻释放不死锁。 */
export function requestPermission(opts: {
  turnId: string
  sessionId: string
  toolName: string
  args: unknown
  target?: string
  outsideWorkspace?: boolean
  summary: string
  signal: AbortSignal
  evMeta?: { depth: number; agent?: string; parent?: string; bg?: true }
}): Promise<PermWaitVerdict> {
  const { turnId, sessionId, toolName, args, target, outsideWorkspace, summary, signal, evMeta } = opts
  if (signal.aborted) return Promise.resolve('cancel')
  const key = genId('perm')
  emit(turnId, sessionId, {
    type: 'permission_request',
    key,
    toolName,
    args,
    ...(target ? { target } : {}),
    ...(outsideWorkspace ? { outsideWorkspace: true } : {}),
    ...(evMeta ?? {})
  })
  notifyPending(turnId, sessionId, { kind: 'perm', toolName, summary })
  const wait = new Promise<PermWaitVerdict>((resolve) => {
    const onAbort = (): void => {
      const cur = pendingPerm.get(key)
      if (!cur) return
      pendingPerm.delete(key)
      emit(turnId, sessionId, { type: 'interaction_resolved', key, kind: 'perm', permDecision: null })
      cur.resolve('cancel')
    }
    signal.addEventListener('abort', onAbort, { once: true })
    pendingPerm.set(key, {
      resolve,
      turnId,
      sessionId,
      dispose: () => signal.removeEventListener('abort', onAbort)
    })
  })
  return timedWait(turnId, wait)
}

/** 处理来自桌面、手机端或远程 IM 的权限审批答复（首到者生效，并广播 interaction_resolved 同步各端）。 */
export function answerPermission(payload: PermissionResponse): boolean {
  if (!payload || typeof payload.key !== 'string' || !isPermDecision(payload.decision)) return false
  const p = pendingPerm.get(payload.key)
  if (!p) return false
  pendingPerm.delete(payload.key)
  p.dispose?.()
  p.resolve(payload.decision)
  emit(p.turnId, p.sessionId, {
    type: 'interaction_resolved',
    key: payload.key,
    kind: 'perm',
    permDecision: payload.decision
  })
  return true
}
