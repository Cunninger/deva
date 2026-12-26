/**
 * 工作区只读变更审阅的共享类型（主进程、preload、渲染层共用）。
 * 注意：不依赖 main/，避免跨进程边界引用。
 */

export type GitReviewLetter = 'M' | 'A' | 'D' | 'U' | 'R' | 'C' | 'T' | '?'

export interface GitReviewFile {
  /** 绝对路径（回传主进程时仍会做 assertInside 校验） */
  path: string
  /** 相对仓库根路径 */
  rel: string
  /** 文件名 */
  name: string
  /** 相对目录（顶层为空串） */
  dir: string
  /** 合并后的主状态字母（冲突=U，未跟踪=?，其余取暂存/工作区状态） */
  letter: GitReviewLetter
  staged: boolean
  unstaged: boolean
  conflicted: boolean
  untracked: boolean
  additions: number
  deletions: number
  binary: boolean
}

export interface GitWorkspaceSummary {
  isRepo: boolean
  root: string
  branch: string | null
  totalFiles: number
  totalAdditions: number
  totalDeletions: number
  files: GitReviewFile[]
}
