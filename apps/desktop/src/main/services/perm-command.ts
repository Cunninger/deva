/**
 * Shell 命令拆分与安全前缀提取（纯函数，供会话级「本会话始终允许」记住命令前缀使用）。
 * 保守降级原则：凡含换行、命令替换、重定向、子 Shell 括号、未闭合引号、高危动词或解释器的命令一律返回 null，
 * 迫使每次重新询问，杜绝 `git status && rm -rf ...` 或 `git status > file` 搭便车自动放行。
 */

/** 高危操作、任意脚本解释器、远程传输或可间接执行命令的工具：永不生成会话级自动放行前缀。 */
const NEVER_REMEMBER_VERBS = new Set([
  'rm', 'rmdir', 'mv', 'dd', 'mkfs', 'sudo', 'su', 'doas', 'chmod', 'chown', 'chgrp',
  'curl', 'wget', 'eval', 'exec', 'source', '.', 'sh', 'bash', 'zsh', 'dash', 'fish',
  'ksh', 'csh', 'tcsh', 'osascript', 'powershell', 'pwsh', 'cmd', 'awk', 'sed', 'perl',
  'ruby', 'php', 'lua', 'find', 'xargs', 'ssh', 'scp', 'sftp', 'rsync', 'nc', 'ncat',
  'kill', 'pkill', 'killall'
])

/** 多子命令 CLI：必须带非选项子命令词（如 `git status`、`pnpm typecheck`），禁止仅按首词宽泛放行。 */
const MULTI_WORD_CLIS = new Set([
  'git', 'pnpm', 'npm', 'npx', 'yarn', 'bun', 'corepack', 'cargo', 'go',
  'python', 'python3', 'pip', 'pip3', 'uv', 'pytest', 'vitest', 'jest',
  'node', 'tsx', 'tsc', 'openspec', 'docker', 'kubectl', 'gh', 'brew'
])

/** 可能劫持动态库、加载器或外部钩子的环境变量前缀：出现时不做前缀自动放行。 */
const UNSAFE_ENV_RE = /^(?:LD_|DYLD_|PATH$|NODE_OPTIONS$|PYTHON|GIT_|BASH_ENV$|ENV$|SHELLOPTS$)/i

/**
 * 拆分单行无重定向/无命令替换的 Shell 命令为顶层子命令段。
 * 凡含换行、反引号、$()、重定向（> / <）、子 Shell 括号或未闭合引号，保守返回 null（逐次询问，不记住前缀）。
 */
export function splitShellSegments(command: string): string[] | null {
  const trimmed = command.trim()
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null
  const segments: string[] = []
  let cur = ''
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    const next = trimmed[i + 1]
    if (inSingle) {
      if (ch === "'") inSingle = false
      cur += ch
      continue
    }
    if (ch === '\\') {
      if (next === undefined) return null
      cur += ch + next
      i++
      continue
    }
    if (ch === '`' || (ch === '$' && (next === '(' || next === '{'))) return null
    if (inDouble) {
      if (ch === '"') inDouble = false
      cur += ch
      continue
    }
    if (ch === "'") {
      inSingle = true
      cur += ch
    } else if (ch === '"') {
      inDouble = true
      cur += ch
    } else if (ch === '>' || ch === '<' || ch === '(' || ch === ')') {
      return null
    } else if ((ch === '&' && next === '&') || (ch === '|' && (next === '|' || next === '&'))) {
      if (!cur.trim()) return null
      segments.push(cur.trim())
      cur = ''
      i++
    } else if (ch === ';' || ch === '|' || ch === '&') {
      if (!cur.trim()) return null
      segments.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  if (inSingle || inDouble || !cur.trim()) return null
  segments.push(cur.trim())
  return segments
}

function tokenizeWords(segment: string): string[] | null {
  const words: string[] = []
  let cur = ''
  let inSingle = false
  let inDouble = false
  let hasChar = false
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]
    if (inSingle) {
      if (ch === "'") inSingle = false
      else cur += ch
      hasChar = true
    } else if (ch === '\\') {
      if (i + 1 >= segment.length) return null
      cur += segment[++i]
      hasChar = true
    } else if (inDouble) {
      if (ch === '"') inDouble = false
      else cur += ch
      hasChar = true
    } else if (ch === "'") {
      inSingle = true
      hasChar = true
    } else if (ch === '"') {
      inDouble = true
      hasChar = true
    } else if (/\s/.test(ch)) {
      if (hasChar) {
        words.push(cur)
        cur = ''
        hasChar = false
      }
    } else {
      cur += ch
      hasChar = true
    }
  }
  if (inSingle || inDouble) return null
  if (hasChar) words.push(cur)
  return words
}

/** 从单个子命令段推导安全可记住前缀；高危动词、相对脚本路径或带危险环境变量时返回 null。 */
export function deriveCommandPrefix(segment: string): string | null {
  const rawWords = tokenizeWords(segment.trim())
  if (!rawWords || rawWords.length === 0) return null
  let idx = 0
  while (idx < rawWords.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawWords[idx])) {
    const key = rawWords[idx].slice(0, rawWords[idx].indexOf('='))
    if (UNSAFE_ENV_RE.test(key)) return null
    idx++
  }
  const words = rawWords.slice(idx)
  if (words.length === 0) return null
  const w0 = words[0]
  if (w0.startsWith('./') || w0.startsWith('../') || w0.startsWith('~')) return null
  const base = (w0.split(/[\\/]/).pop() ?? w0).toLowerCase()
  if (!base || NEVER_REMEMBER_VERBS.has(base)) return null
  if (MULTI_WORD_CLIS.has(base)) {
    const w1 = words[1]
    if (!w1 || w1.startsWith('-') || /[\\/]/.test(w1)) return null
    return `${base} ${w1}`
  }
  return /[\\/]/.test(w0) ? null : base
}
