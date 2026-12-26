import type { SessionLiveState, SessionMeta } from '../store/chat'
import { basename } from './shell-common'

export const SECTION_DEFAULT_LIMIT = 6
export const STALE_WORKSPACE_MS = 30 * 24 * 60 * 60 * 1000

/** 分组与层级后的展示项。 */
export interface DisplaySessionItem {
  session: SessionMeta
  isChild: boolean
  hiddenBranchCount: number
  localBranchesOpen: boolean
  totalBranchCount: number
}

export interface DisplaySessionSection {
  key: string
  kind: 'workspace' | 'recent'
  label: string
  focusRoot: string | null
  latestAt: number
  sessionCount: number
  hasAttention: boolean
  hasStreaming: boolean
  containsActive: boolean
  items: DisplaySessionItem[]
}

function nestForkChildren(
  list: SessionMeta[],
  revealChildren: boolean,
  currentSessionId: string,
  expandedParents: ReadonlySet<string>
): DisplaySessionItem[] {
  const byId = new Set(list.map((s) => s.id))
  const childrenByParent = new Map<string, SessionMeta[]>()
  const top: SessionMeta[] = []

  for (const s of list) {
    const pid = s.forkedFrom?.sessionId
    if (pid && byId.has(pid) && pid !== s.id) {
      const arr = childrenByParent.get(pid) ?? []
      arr.push(s)
      childrenByParent.set(pid, arr)
    } else {
      top.push(s)
    }
  }

  const out: DisplaySessionItem[] = []
  for (const parent of top) {
    const kids = childrenByParent.get(parent.id) ?? []
    if (revealChildren) {
      out.push({
        session: parent,
        isChild: false,
        hiddenBranchCount: 0,
        localBranchesOpen: false,
        totalBranchCount: kids.length
      })
      for (const k of kids) {
        out.push({
          session: k,
          isChild: true,
          hiddenBranchCount: 0,
          localBranchesOpen: false,
          totalBranchCount: 0
        })
      }
      continue
    }

    if (expandedParents.has(parent.id) && kids.length > 0) {
      out.push({
        session: parent,
        isChild: false,
        hiddenBranchCount: 0,
        localBranchesOpen: true,
        totalBranchCount: kids.length
      })
      for (const k of kids) {
        out.push({
          session: k,
          isChild: true,
          hiddenBranchCount: 0,
          localBranchesOpen: false,
          totalBranchCount: 0
        })
      }
      continue
    }

    const hidden = kids.filter((k) => k.id !== currentSessionId)
    out.push({
      session: parent,
      isChild: false,
      hiddenBranchCount: hidden.length,
      localBranchesOpen: false,
      totalBranchCount: kids.length
    })
    for (const k of kids) {
      if (k.id === currentSessionId) {
        out.push({
          session: k,
          isChild: true,
          hiddenBranchCount: 0,
          localBranchesOpen: false,
          totalBranchCount: 0
        })
      }
    }
  }
  return out
}

function buildSection(
  key: string,
  kind: 'workspace' | 'recent',
  label: string,
  focusRoot: string | null,
  list: SessionMeta[],
  revealChildren: boolean,
  currentSessionId: string,
  sessionStates: Record<string, SessionLiveState>,
  expandedParents: ReadonlySet<string>
): DisplaySessionSection {
  let latestAt = 0
  let hasAttention = false
  let hasStreaming = false
  let containsActive = false
  for (const s of list) {
    if (s.updatedAt > latestAt) latestAt = s.updatedAt
    if (s.id === currentSessionId) containsActive = true
    const st = sessionStates[s.id]
    if (!s.archived && st?.attention) hasAttention = true
    if (st?.streaming) hasStreaming = true
  }
  return {
    key,
    kind,
    label,
    focusRoot,
    latestAt,
    sessionCount: list.length,
    hasAttention,
    hasStreaming,
    containsActive,
    items: nestForkChildren(list, revealChildren, currentSessionId, expandedParents)
  }
}

export function buildSessionDisplaySections(
  ordered: SessionMeta[],
  groupMode: 'workspace' | 'recent',
  revealChildren: boolean,
  currentSessionId: string,
  sessionStates: Record<string, SessionLiveState>,
  expandedParents: ReadonlySet<string>,
  recentLabel: string
): DisplaySessionSection[] {
  if (groupMode === 'recent') {
    return [
      buildSection(
        '__all__',
        'recent',
        recentLabel,
        null,
        ordered,
        revealChildren,
        currentSessionId,
        sessionStates,
        expandedParents
      )
    ]
  }

  const wsGroups = new Map<string, SessionMeta[]>()
  const unmounted: SessionMeta[] = []

  for (const s of ordered) {
    if (s.focusRoot) {
      const arr = wsGroups.get(s.focusRoot) ?? []
      arr.push(s)
      wsGroups.set(s.focusRoot, arr)
    } else {
      unmounted.push(s)
    }
  }

  const sections: DisplaySessionSection[] = []
  for (const [root, list] of wsGroups.entries()) {
    sections.push(
      buildSection(
        `ws:${root}`,
        'workspace',
        basename(root),
        root,
        list,
        revealChildren,
        currentSessionId,
        sessionStates,
        expandedParents
      )
    )
  }
  if (unmounted.length > 0) {
    sections.push(
      buildSection(
        '__recent__',
        'recent',
        recentLabel,
        null,
        unmounted,
        revealChildren,
        currentSessionId,
        sessionStates,
        expandedParents
      )
    )
  }

  // 所有分组统一按组内最新活跃时间倒序排列，不再让陈旧工作区永远压在「最近」上面。
  sections.sort((a, b) => b.latestAt - a.latestAt)
  return sections
}

export function isSectionCollapsed(
  section: DisplaySessionSection,
  collapsedMap: Record<string, boolean>
): boolean {
  if (typeof collapsedMap[section.key] === 'boolean') return collapsedMap[section.key]
  if (
    section.kind === 'workspace' &&
    !section.containsActive &&
    !section.hasAttention &&
    !section.hasStreaming &&
    Date.now() - section.latestAt > STALE_WORKSPACE_MS
  ) {
    return true
  }
  return false
}

export function sliceSectionItems(
  items: DisplaySessionItem[],
  currentSessionId: string,
  showAll: boolean,
  disableLimit: boolean
): { visible: DisplaySessionItem[]; hiddenCount: number } {
  if (showAll || disableLimit || items.length <= SECTION_DEFAULT_LIMIT) {
    return { visible: items, hiddenCount: 0 }
  }
  const visible = items.slice(0, SECTION_DEFAULT_LIMIT)
  const tailIdx = items.findIndex((it, idx) => idx >= SECTION_DEFAULT_LIMIT && it.session.id === currentSessionId)
  if (tailIdx >= 0) {
    const activeItem = items[tailIdx]
    if (activeItem.isChild && activeItem.session.forkedFrom?.sessionId) {
      const parentId = activeItem.session.forkedFrom.sessionId
      const parentItem = items.find((it) => it.session.id === parentId)
      if (parentItem && !visible.some((it) => it.session.id === parentId)) {
        visible.push(parentItem)
      }
    }
    visible.push(activeItem)
  }
  return { visible, hiddenCount: Math.max(0, items.length - visible.length) }
}
