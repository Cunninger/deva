/**
 * 计算本次 Release 的版本号与发布策略，并写入 GITHUB_OUTPUT。
 *
 * 规则：
 * - 推送 v* tag：按该 tag 的版本构建并发布（忽略与 package.json 的历史差异）。
 * - 推送 main 分支：
 *   - 若 HEAD 已存在 v* tag，则跳过重复发版（should_build=false）。
 *   - 否则读取 apps/desktop/package.json 与现有正式版 tag，取较大者：
 *     - 若 package.json 版本高于最新正式版 tag（或尚无 tag），直接使用 package.json 版本（如首发 v0.2.0）；
 *     - 否则自动在最新正式版 tag 上递增 patch（如 v0.2.0 -> v0.2.1）。
 *   - 若候选 tag 已存在，继续递增 patch 直至唯一。
 * - 手动 workflow_dispatch：支持通过 INPUT_VERSION 指定版本、INPUT_PUBLISH 控制是否发布。
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const PKG_PATH = fileURLToPath(new URL('../../apps/desktop/package.json', import.meta.url))
const FULL_TAG_RE = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/
const FULL_VER_RE = /^(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/
const STABLE_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/
const BASE_VER_RE = /^v?(\d+)\.(\d+)\.(\d+)/

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function tagExists(tag) {
  try {
    git('rev-parse', '-q', '--verify', `refs/tags/${tag}`)
    return true
  } catch {
    return false
  }
}

function compareStable(a, b) {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  return a.patch - b.patch
}

function parseStable(text, re) {
  const m = re.exec(text)
  if (!m) return null
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) }
}

function latestStableTag() {
  const tags = git('tag', '-l', 'v*').split('\n').filter(Boolean)
  const parsed = tags.map((t) => parseStable(t, STABLE_TAG_RE)).filter(Boolean)
  if (!parsed.length) return null
  parsed.sort((a, b) => compareStable(b, a))
  return parsed[0]
}

function writeOutputs(outputs) {
  const lines = Object.entries(outputs).map(([k, v]) => `${k}=${v}`)
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf8')
  }
  for (const line of lines) console.log(line)
}

function main() {
  const eventName = process.env.EVENT_NAME || ''
  const refType = process.env.REF_TYPE || ''
  const refName = process.env.REF_NAME || ''
  const inputPublish = process.env.INPUT_PUBLISH ?? ''
  const inputVersion = (process.env.INPUT_VERSION || '').trim()

  if (refType === 'tag') {
    const m = FULL_TAG_RE.exec(refName)
    if (!m) {
      console.error(`无效的发布 tag：${refName}（需匹配 vX.Y.Z 或 vX.Y.Z-pre）`)
      process.exit(1)
    }
    const version = m[1]
    console.log(`检测到 tag 触发，按 ${refName} 构建并发布。`)
    writeOutputs({ should_build: 'true', should_publish: 'true', version, tag: refName })
    return
  }

  if (eventName === 'push') {
    const headTags = git('tag', '--points-at', 'HEAD', 'v*')
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => /^v\d+\.\d+\.\d+/.test(s))
    if (headTags.length) {
      console.log(`HEAD 已有版本 tag（${headTags.join(', ')}），跳过重复发版。`)
      writeOutputs({ should_build: 'false', should_publish: 'false', version: '', tag: '' })
      return
    }
  }

  let version = ''
  let tag = ''

  if (eventName === 'workflow_dispatch' && inputVersion) {
    const normalized = inputVersion.replace(/^v/, '')
    if (!FULL_VER_RE.test(normalized)) {
      console.error(`无效的手动版本号：${inputVersion}（需匹配 X.Y.Z 或 X.Y.Z-pre）`)
      process.exit(1)
    }
    version = normalized
    tag = `v${version}`
    console.log(`手动指定版本：${tag}`)
  } else {
    const pkg = JSON.parse(readFileSync(PKG_PATH, 'utf8'))
    const pkgSemver = parseStable(String(pkg.version || ''), BASE_VER_RE)
    if (!pkgSemver) {
      console.error(`无法解析 apps/desktop/package.json 中的版本号：${pkg.version}`)
      process.exit(1)
    }
    const latest = latestStableTag()
    const candidate =
      !latest || compareStable(pkgSemver, latest) > 0
        ? { ...pkgSemver }
        : { major: latest.major, minor: latest.minor, patch: latest.patch + 1 }

    while (tagExists(`v${candidate.major}.${candidate.minor}.${candidate.patch}`)) {
      candidate.patch += 1
    }
    version = `${candidate.major}.${candidate.minor}.${candidate.patch}`
    tag = `v${version}`
    console.log(
      `自动计算发布版本：${tag}（package.json=${pkg.version}，最新正式 tag=${
        latest ? `v${latest.major}.${latest.minor}.${latest.patch}` : '无'
      }）`
    )
  }

  const shouldPublish = eventName === 'workflow_dispatch' && inputPublish === 'false' ? 'false' : 'true'
  writeOutputs({ should_build: 'true', should_publish: shouldPublish, version, tag })
}

main()
