import { promises as fs } from 'node:fs'
import { resolve } from 'node:path'
import { ipcMain } from 'electron'
import type { GitReviewFile, GitReviewLetter, GitWorkspaceSummary } from '../../shared/git-review'
import { assertInside, insideRootFlags } from './fs-guard'
import {
  diffUntracked,
  looksBinary,
  parsePorcelainV2,
  parseUnifiedDiff,
  runGitRaw,
  type GitDiffLine,
  type GitFileStatus
} from './git'

/**
 * 工作区只读变更审阅服务（主进程）。
 *
 * 与 git.ts 的区别：
 * - 只读：不执行 add/reset/checkout/commit 等任何写操作；
 * - 汇总：一次调用返回去重后的文件清单及增删行数（相对 HEAD；兼容无 HEAD 首提交前仓库与未跟踪文件）；
 * - 复用：直接调用 git.ts 导出的 runGitRaw / parsePorcelainV2 / parseUnifiedDiff / diffUntracked / looksBinary。
 */

const UNTRACKED_STAT_CAP = 60
const MAX_UNTRACKED_BYTES = 2 * 1024 * 1024

interface NumstatEntry {
  additions: number
  deletions: number
  binary: boolean
}

function emptySummary(root: string): GitWorkspaceSummary {
  return {
    isRepo: false,
    root,
    branch: null,
    totalFiles: 0,
    totalAdditions: 0,
    totalDeletions: 0,
    files: []
  }
}

function mergeParsedFiles(
  conflicts: GitFileStatus[],
  staged: GitFileStatus[],
  unstaged: GitFileStatus[]
): GitReviewFile[] {
  const map = new Map<string, GitReviewFile>()
  const upsert = (f: GitFileStatus, primaryLetter: GitReviewLetter): void => {
    const existing = map.get(f.rel)
    if (!existing) {
      map.set(f.rel, {
        path: f.path,
        rel: f.rel,
        name: f.name,
        dir: f.dir,
        letter: primaryLetter,
        staged: f.staged,
        unstaged: f.unstaged,
        conflicted: f.conflicted,
        untracked: f.untracked,
        additions: 0,
        deletions: 0,
        binary: false
      })
      return
    }
    existing.staged = existing.staged || f.staged
    existing.unstaged = existing.unstaged || f.unstaged
    existing.conflicted = existing.conflicted || f.conflicted
    existing.untracked = existing.untracked || f.untracked
    if (f.conflicted) existing.letter = 'U'
    else if (f.untracked && !existing.conflicted) existing.letter = '?'
  }

  for (const f of conflicts) upsert(f, 'U')
  for (const f of staged) upsert(f, f.letter)
  for (const f of unstaged) upsert(f, f.untracked ? '?' : f.letter)
  return [...map.values()]
}

function parseNumstatZ(stdout: string, target: Map<string, NumstatEntry>): void {
  if (!stdout) return
  const parts = stdout.split('\0')
  for (const part of parts) {
    if (!part) continue
    const tab1 = part.indexOf('\t')
    if (tab1 < 0) continue
    const tab2 = part.indexOf('\t', tab1 + 1)
    if (tab2 < 0) continue
    const addStr = part.slice(0, tab1)
    const delStr = part.slice(tab1 + 1, tab2)
    const rel = part.slice(tab2 + 1)
    if (!rel) continue
    const prev = target.get(rel) ?? { additions: 0, deletions: 0, binary: false }
    if (addStr === '-' || delStr === '-') {
      prev.binary = true
    } else {
      prev.additions += parseInt(addStr, 10) || 0
      prev.deletions += parseInt(delStr, 10) || 0
    }
    target.set(rel, prev)
  }
}

async function countUntrackedFile(absPath: string): Promise<NumstatEntry> {
  try {
    const st = await fs.stat(absPath)
    if (!st.isFile()) return { additions: 0, deletions: 0, binary: false }
    if (st.size > MAX_UNTRACKED_BYTES) return { additions: 0, deletions: 0, binary: true }
    const buf = await fs.readFile(absPath)
    if (looksBinary(buf)) return { additions: 0, deletions: 0, binary: true }
    const lines = buf.toString('utf8').split('\n')
    if (lines.length && lines[lines.length - 1] === '') lines.pop()
    return { additions: lines.length, deletions: 0, binary: false }
  } catch {
    return { additions: 0, deletions: 0, binary: false }
  }
}

async function buildReviewSummary(dir: string): Promise<GitWorkspaceSummary> {
  assertInside(dir)
  const st = await runGitRaw(dir, [
    'status',
    '--porcelain=v2',
    '--branch',
    '--untracked-files=all',
    '-z'
  ])
  if (st.code !== 0) return emptySummary(dir)

  const top = await runGitRaw(dir, ['rev-parse', '--show-toplevel'])
  const root = top.code === 0 && top.stdout.trim() ? resolve(top.stdout.trim()) : resolve(dir)
  const parsed = parsePorcelainV2(st.stdout, root)
  const merged = mergeParsedFiles(parsed.conflicts, parsed.staged, parsed.unstaged)
  const flags = await insideRootFlags(merged.map((f) => f.path))
  const files = merged.filter((_, i) => flags[i])

  const stats = new Map<string, NumstatEntry>()
  const head = await runGitRaw(root, ['rev-parse', '-q', '--verify', 'HEAD'])
  if (head.code === 0) {
    const ns = await runGitRaw(root, ['diff', '--numstat', '--no-renames', '-z', 'HEAD', '--'])
    if (ns.code === 0) parseNumstatZ(ns.stdout, stats)
  } else {
    const [cachedNs, wtNs] = await Promise.all([
      runGitRaw(root, ['diff', '--cached', '--numstat', '--no-renames', '-z', '--']),
      runGitRaw(root, ['diff', '--numstat', '--no-renames', '-z', '--'])
    ])
    if (cachedNs.code === 0) parseNumstatZ(cachedNs.stdout, stats)
    if (wtNs.code === 0) parseNumstatZ(wtNs.stdout, stats)
  }

  let untrackedCounted = 0
  for (const file of files) {
    const ns = stats.get(file.rel)
    if (ns) {
      file.additions = ns.additions
      file.deletions = ns.deletions
      file.binary = ns.binary
    } else if (file.untracked && untrackedCounted < UNTRACKED_STAT_CAP) {
      untrackedCounted += 1
      const counted = await countUntrackedFile(file.path)
      file.additions = counted.additions
      file.deletions = counted.deletions
      file.binary = counted.binary
    }
  }

  files.sort((a, b) => a.rel.localeCompare(b.rel))
  let totalAdditions = 0
  let totalDeletions = 0
  for (const f of files) {
    totalAdditions += f.additions
    totalDeletions += f.deletions
  }

  return {
    isRepo: true,
    root,
    branch: parsed.branch,
    totalFiles: files.length,
    totalAdditions,
    totalDeletions,
    files
  }
}

async function readReviewFileDiff(
  dir: string,
  filePath: string,
  opts: { untracked?: boolean } = {}
): Promise<GitDiffLine[]> {
  assertInside(dir)
  const abs = resolve(filePath)
  assertInside(abs)
  if (opts.untracked) return diffUntracked(abs)

  const head = await runGitRaw(dir, ['rev-parse', '-q', '--verify', 'HEAD'])
  if (head.code === 0) {
    const res = await runGitRaw(dir, ['diff', '--no-color', '--no-ext-diff', 'HEAD', '--', abs])
    if (res.code !== 0) return []
    return parseUnifiedDiff(res.stdout)
  }

  // 无 HEAD（首提交前）：合并已暂存与工作区差异，仍为空则回退按新增全文展示。
  const [cached, wt] = await Promise.all([
    runGitRaw(dir, ['diff', '--cached', '--no-color', '--no-ext-diff', '--', abs]),
    runGitRaw(dir, ['diff', '--no-color', '--no-ext-diff', '--', abs])
  ])
  const combined = `${cached.stdout}${cached.stdout && wt.stdout ? '\n' : ''}${wt.stdout}`
  if (combined.trim()) return parseUnifiedDiff(combined)
  return diffUntracked(abs)
}

export function registerGitReviewIpc(): void {
  ipcMain.handle(
    'git:review-summary',
    async (_e, dir: string): Promise<GitWorkspaceSummary> => buildReviewSummary(dir)
  )

  ipcMain.handle(
    'git:review-file-diff',
    async (
      _e,
      dir: string,
      filePath: string,
      opts?: { untracked?: boolean }
    ): Promise<GitDiffLine[]> => readReviewFileDiff(dir, filePath, opts)
  )
}
