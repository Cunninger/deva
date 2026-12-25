/**
 * 对话分叉（主进程）：从任意已完成轮次（闭区间 0..turn）或整段对话派生独立的新分支会话。
 * 保持源对话与工作区磁盘文件完全不变，按截点裁剪展示边车并复用全局内容寻址媒体池。
 */
import { ipcMain } from 'electron'
import type { ChatForkError, ChatForkRequest, ChatForkResult } from '../../shared/chat-protocol'
import type { ContentPart, Message } from '../providers/types'
import { isEn } from '../locale'
import { publishSessionsChanged } from './chat-bus'
import { displayOf } from './chat-display'
import { repairDanglingToolUses, turnRanges } from './chat-history'
import { genId, historyLocked } from './chat-state'
import { deriveTitle, getSession, putSession, type StoredSession } from './chat-store'
import { TITLE_MAX } from './chat-title'
import { isCompactionSummary } from './compaction'
import { trustRoot } from './fs-guard'
import { findTaskBySession } from './tasks'

type ValidatedSource =
  | { ok: true; src: StoredSession; ranges: { start: number; end: number }[] }
  | { ok: false; error: ChatForkError }

function cloneValue<T>(val: T): T {
  if (val === null || typeof val !== 'object') return val
  try {
    return structuredClone(val)
  } catch {
    return val
  }
}

/**
 * 深拷贝可变消息结构，同时保留 image / document 二进制块的对象引用：
 * 避免 clearStaleToolResults / repairDanglingToolUses 原地改写跨分支互串，且让落盘时 mediaReplacer
 * 直接命中 media-store 的 WeakMap 哈希缓存，零重复计算 SHA-256。
 */
function clonePart(part: ContentPart): ContentPart {
  if (part.type === 'image' || part.type === 'document') return part
  if (part.type === 'tool_result') {
    return {
      ...part,
      ...(part.images ? { images: [...part.images] } : {}),
      ...(part.listing ? { listing: cloneValue(part.listing) } : {})
    }
  }
  if (part.type === 'tool_use') {
    return { ...part, input: cloneValue(part.input) }
  }
  return {
    ...part,
    ...(part.listing ? { listing: cloneValue(part.listing) } : {})
  }
}

function cloneMessage(m: Message): Message {
  if (typeof m.content === 'string') return { role: m.role, content: m.content }
  return { role: m.role, content: m.content.map(clonePart) }
}

/** 校验源对话是否允许分叉：排除不存在、成员子会话、定时任务会话、忙碌锁定态与零轮次空会话。 */
export function validateForkSource(sessionId: unknown): ValidatedSource {
  if (typeof sessionId !== 'string' || !sessionId) return { ok: false, error: 'no-session' }
  const src = getSession(sessionId)
  if (!src) return { ok: false, error: 'no-session' }
  if (src.parentId || src.id.startsWith('task-') || findTaskBySession(src.id))
    return { ok: false, error: 'unsupported' }
  if (historyLocked(src.id)) return { ok: false, error: 'busy' }
  const ranges = turnRanges(src.messages)
  if (ranges.length === 0) return { ok: false, error: 'empty' }
  return { ok: true, src, ranges }
}

/**
 * 按闭区间 0..turn 截取消息并剥离末尾紧邻的压缩摘要：
 * 若后期压缩的切点恰落在第 turn+1 轮起点，摘要位于 ranges[turn].end - 1；剥离后可保留末轮原文，
 * 避免模型视图退化为仅剩摘要以及对话底部出现孤立压缩分隔条。
 */
export function sliceMessagesForFork(
  messages: Message[],
  ranges: { start: number; end: number }[],
  turn?: number
): { targetTurn: number; cut: number; messages: Message[] } | null {
  const k = turn === undefined ? ranges.length - 1 : turn
  if (!Number.isInteger(k) || k < 0 || k >= ranges.length) return null
  let cut = ranges[k].end
  while (cut > 0 && isCompactionSummary(messages[cut - 1])) cut--
  return { targetTurn: k, cut, messages: messages.slice(0, cut).map(cloneMessage) }
}

function collectToolUseIds(messages: Message[]): Set<string> {
  const ids = new Set<string>()
  for (const m of messages) {
    if (typeof m.content === 'string') continue
    for (const p of m.content) if (p.type === 'tool_use') ids.add(p.id)
  }
  return ids
}

function pruneRecord<T>(
  rec: Record<string, T> | undefined,
  liveIds: Set<string>,
  clone: (v: T) => T = (v) => v
): Record<string, T> | undefined {
  if (!rec) return undefined
  const out: Record<string, T> = {}
  let count = 0
  for (const [k, v] of Object.entries(rec)) {
    if (!liveIds.has(k)) continue
    out[k] = clone(v)
    count++
  }
  return count > 0 ? out : undefined
}

/** 解析源对话的干净基础标题快照（用于 forkedFrom.title）与新分支标题（不重复堆叠分支后缀）。 */
export function resolveForkTitles(
  srcTitle: string,
  forked: StoredSession,
  en = isEn()
): { originTitle: string; forkTitle: string } {
  const suffix = en ? ' · Fork' : ' · 分支'
  const rawOrigin = srcTitle.replace(/\s+/g, ' ').trim()
  let base = rawOrigin
  for (const known of [' · 分支', ' · Fork']) {
    if (base.endsWith(known) && base.length > known.length) {
      base = base.slice(0, -known.length).trim()
      break
    }
  }
  if (!base) {
    const first = displayOf(forked).find((m) => m.role === 'user' && !m.notify && !m.quiet && !m.task && !m.handoff)
    if (first?.role === 'user')
      base = deriveTitle(first.text) || deriveTitle(first.attachments.map((a) => a.name).join(' '))
  }
  if (!base) base = en ? 'New chat' : '新对话'
  const originTitle = (rawOrigin || base).slice(0, TITLE_MAX)
  const forkTitle =
    base.length + suffix.length <= TITLE_MAX
      ? `${base}${suffix}`
      : `${base.slice(0, Math.max(1, TITLE_MAX - suffix.length - 1)).trimEnd()}…${suffix}`
  return { originTitle, forkTitle }
}

/** 生成本地化且不重复堆叠后缀的分支标题，并在超长时优先截断基础标题以完整保留后缀。 */
export function buildForkTitle(srcTitle: string, forked: StoredSession, en = isEn()): string {
  return resolveForkTitles(srcTitle, forked, en).forkTitle
}

/** 执行对话分叉、裁剪全部边车、原子持久化并通知多端列表刷新。 */
export function forkSession(req: ChatForkRequest): ChatForkResult {
  const check = validateForkSource(req?.sessionId)
  if (!check.ok) return check
  const { src, ranges } = check

  const sliced = sliceMessagesForFork(src.messages, ranges, req.turn)
  if (!sliced) return { ok: false, error: 'bad-turn' }
  const { targetTurn, cut, messages } = sliced

  const en = isEn()
  const liveUseIds = collectToolUseIds(messages)
  const goneUseIds = collectToolUseIds(src.messages.slice(cut))

  const summaries = pruneRecord(src.summaries, liveUseIds) ?? {}
  let background: Record<string, 'running' | 'ok' | 'error'> | undefined
  if (src.background) {
    const bgOut: Record<string, 'running' | 'ok' | 'error'> = {}
    let bgCount = 0
    for (const [id, st] of Object.entries(src.background)) {
      if (!liveUseIds.has(id)) continue
      if (st === 'running') {
        bgOut[id] = 'error'
        summaries[id] ??= en ? 'Did not continue in branch' : '未随分支继续'
      } else {
        bgOut[id] = st
      }
      bgCount++
    }
    if (bgCount > 0) background = bgOut
  }

  const todos = src.todos
    ?.filter((e) => !goneUseIds.has(e.id))
    .map((e) => ({ ...e, items: e.items.map((it) => ({ ...it })) }))
  const liveListIds = new Set((todos ?? []).map((e) => e.listId))
  const todoCancelled = src.todoCancelled?.filter((id) => liveListIds.has(id))
  const notices = src.notices?.filter((nt) => nt.after <= cut).map((nt) => ({ ...nt }))

  const now = Date.now()
  const focusRoot = src.focusRoot ?? null
  if (typeof focusRoot === 'string' && focusRoot.trim()) trustRoot(focusRoot)

  const forked: StoredSession = {
    id: genId('sess'),
    title: '',
    titleSource: 'ai',
    createdAt: now,
    updatedAt: now,
    messages,
    personaId: src.personaId,
    focusRoot,
    model: src.model,
    effort: src.effort,
    ...(src.permMode ? { permMode: src.permMode } : {}),
    lastRequestAt: src.lastRequestAt ?? src.updatedAt,
    ...(cut === src.messages.length && src.lastInputTokens ? { lastInputTokens: src.lastInputTokens } : {}),
    proposals: pruneRecord(src.proposals, liveUseIds),
    asks: pruneRecord(src.asks, liveUseIds, (a) => ({ answers: a.answers ? [...a.answers] : null })),
    ...(Object.keys(summaries).length > 0 ? { summaries } : {}),
    delivered: pruneRecord(src.delivered, liveUseIds, (paths) => [...paths]),
    ...(background ? { background } : {}),
    durations: pruneRecord(src.durations, liveUseIds),
    plans: pruneRecord(src.plans, liveUseIds, (p) => ({ ...p })),
    autotasks: pruneRecord(src.autotasks, liveUseIds, (a) => ({ ...a })),
    ...(notices?.length ? { notices } : {}),
    ...(todos?.length ? { todos } : {}),
    ...(todoCancelled?.length ? { todoCancelled } : {})
  }

  repairDanglingToolUses(forked)
  const { originTitle, forkTitle } = resolveForkTitles(src.title, forked, en)
  forked.title = forkTitle
  forked.forkedFrom = { sessionId: src.id, title: originTitle, turn: targetTurn }

  const meta = putSession(forked)
  publishSessionsChanged()
  return { ok: true, session: meta, messages: displayOf(forked) }
}

export function registerChatForkIpc(): void {
  ipcMain.handle('chat:fork', (_e, payload: ChatForkRequest): ChatForkResult => forkSession(payload))
}
