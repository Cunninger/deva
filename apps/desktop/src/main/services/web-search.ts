import { app } from 'electron'
import { describeNetError, httpFetch } from '../http'
import { isEn } from '../locale'
import type { ToolSpec } from '../providers/types'
import { getConfig } from './config'
import { getSecret } from './secrets'
import { spillLongOutput } from './tool-results'
import type { ToolContext, ToolResult } from './tools'

/**
 * 内置联网搜索工具（web_search）：规格、多后端路由与免密钥双源网页兜底。
 *
 * 后端模式（config.json -> webSearch.provider，缺省 'auto'）：
 *  - 'auto'：优先按序选用已配置密钥 / 实例地址的后端（tavily -> bocha -> serper -> brave -> searxng）；
 *    均未配置时自动回退免密钥网页搜索（中文优先 Bing 国内版 -> DuckDuckGo HTML，英文反之）。
 *  - 显式指定（tavily / bocha / serper / brave / searxng）：只走该后端，缺凭据时直接报可操作的配置提示。
 *
 * 合规底线：免密钥网页搜索遇到 HTTP 202/403/429 或人机验证挑战页时立即放弃该源，绝不求解或绕过验证码。
 */

export const SEARCH_PROVIDERS = ['auto', 'tavily', 'bocha', 'serper', 'brave', 'searxng'] as const
export type SearchProviderId = (typeof SEARCH_PROVIDERS)[number]
export type KeyedSearchProvider = 'tavily' | 'bocha' | 'serper' | 'brave'

export const RECENCY_VALUES = ['day', 'week', 'month', 'year'] as const
export type SearchRecency = (typeof RECENCY_VALUES)[number]

export interface WebSearchConfig {
  provider: SearchProviderId
  searxngUrl: string
}

export interface NormalizedSearchArgs {
  query: string
  maxResults: number
  recency?: SearchRecency
  includeDomains: string[]
  excludeDomains: string[]
}

export interface SearchHit {
  title: string
  url: string
  snippet: string
  publishedAt?: string
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

const KEYED_ORDER: readonly KeyedSearchProvider[] = ['tavily', 'bocha', 'serper', 'brave']
const PROVIDER_LABELS: Record<Exclude<SearchProviderId, 'auto'>, string> = {
  tavily: 'Tavily',
  bocha: 'Bocha (博查)',
  serper: 'Serper',
  brave: 'Brave Search',
  searxng: 'SearXNG'
}

export const SEARCH_SECRET_PREFIX = 'search:'
const SEARCH_TIMEOUT_MS = 15_000
const SEARCH_MAX_BYTES = 1024 * 1024
const SEARCH_TEXT_MAX = 40_000
const DEFAULT_MAX_RESULTS = 8
const MIN_RESULTS = 1
const MAX_RESULTS = 20
const SNIPPET_MAX_CHARS = 320
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export function searchSecretKey(provider: KeyedSearchProvider): string {
  return `${SEARCH_SECRET_PREFIX}${provider}`
}

export const WEB_SEARCH_TOOL_SPEC: ToolSpec = {
  name: 'web_search',
  description:
    '在互联网上按关键词搜索网页，返回匹配结果的标题、链接与摘要列表。用于查最新资料、官方文档、版本发布说明、报错解决方案与新闻动态；拿到候选链接后如需阅读完整正文，再对目标链接调用 web_fetch（静态页 / API）或 browser（靠 JS 渲染 / 需交互的页面）。可选按时间范围（recency）与域名白名单 / 黑名单（include_domains / exclude_domains）过滤；彼此独立的多次搜索请在同一回复里并行调用。',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '搜索关键词（简洁明确的核心词组，可含库名、版本号、报错关键句等）。' },
      max_results: { type: 'integer', description: '最多返回的结果条数（1–20，默认 8）。' },
      recency: {
        type: 'string',
        enum: [...RECENCY_VALUES],
        description: '仅检索近期结果：day=近一天，week=近一周，month=近一月，year=近一年；不限时间则省略。'
      },
      include_domains: {
        type: 'array',
        items: { type: 'string' },
        description: '仅在这些域名内搜索（如 ["developer.mozilla.org", "github.com"]）。可选。'
      },
      exclude_domains: {
        type: 'array',
        items: { type: 'string' },
        description: '排除这些域名的结果（如 ["example.com"]）。可选。'
      }
    },
    required: ['query']
  }
}

// ── 1. 参数归一化与查询修饰符拼装 ─────────────────────────────────────────────────

/** 规范化单个域名：剥离协议、路径、端口与前导通配符，非法或含空白的丢弃。 */
export function cleanDomain(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let s = raw.trim().toLowerCase()
  if (!s) return null
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    try {
      s = new URL(s).hostname.toLowerCase()
    } catch {
      return null
    }
  } else {
    s = s.split(/[/?#]/)[0].replace(/:\d+$/, '')
  }
  s = s.replace(/^\*\./, '').replace(/^\.+|\.+$/g, '')
  if (!s || !/^[a-z0-9.-]+\.[a-z0-9-]{2,}$/i.test(s) || s.includes('..')) return null
  return s
}

function cleanDomainList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  for (const item of raw) {
    const d = cleanDomain(item)
    if (d) seen.add(d)
  }
  return [...seen]
}

export function normalizeSearchArgs(a: Record<string, unknown>): NormalizedSearchArgs {
  const query = typeof a.query === 'string' ? a.query.trim() : ''
  const rawMax = typeof a.max_results === 'number' ? a.max_results : Number(a.max_results)
  const maxResults = Number.isFinite(rawMax)
    ? Math.min(MAX_RESULTS, Math.max(MIN_RESULTS, Math.floor(rawMax)))
    : DEFAULT_MAX_RESULTS
  const recency =
    typeof a.recency === 'string' && (RECENCY_VALUES as readonly string[]).includes(a.recency)
      ? (a.recency as SearchRecency)
      : undefined
  return {
    query,
    maxResults,
    ...(recency ? { recency } : {}),
    includeDomains: cleanDomainList(a.include_domains),
    excludeDomains: cleanDomainList(a.exclude_domains)
  }
}

/** 为非原生支持域名数组的后端把 include/exclude 域名编译成 site: / -site: 查询修饰符。 */
export function composeEffectiveQuery(
  query: string,
  includeDomains: readonly string[],
  excludeDomains: readonly string[]
): string {
  const lower = query.toLowerCase()
  const inc = includeDomains.filter((d) => !lower.includes(`site:${d}`))
  const exc = excludeDomains.filter((d) => !lower.includes(`-site:${d}`))
  const parts = [query.trim()]
  if (inc.length === 1) parts.push(`site:${inc[0]}`)
  else if (inc.length > 1) parts.push(`(${inc.map((d) => `site:${d}`).join(' OR ')})`)
  for (const d of exc) parts.push(`-site:${d}`)
  return parts.filter(Boolean).join(' ')
}

// ── 2. 中止信号与超时控制、响应流截断读取 ─────────────────────────────────────────

export interface SearchSignalHandle {
  signal: AbortSignal
  isTimedOut: () => boolean
  isAborted: () => boolean
  cleanup: () => void
}

export function withSearchSignal(parentSignal?: AbortSignal, timeoutMs = SEARCH_TIMEOUT_MS): SearchSignalHandle {
  const controller = new AbortController()
  let timedOut = false
  let userAborted = Boolean(parentSignal?.aborted)
  const onParentAbort = (): void => {
    userAborted = true
    controller.abort()
  }
  if (userAborted) controller.abort()
  else if (parentSignal) parentSignal.addEventListener('abort', onParentAbort, { once: true })
  const timer = setTimeout(() => {
    if (!controller.signal.aborted) {
      timedOut = true
      controller.abort()
    }
  }, timeoutMs)
  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    isAborted: () => userAborted,
    cleanup: () => {
      clearTimeout(timer)
      parentSignal?.removeEventListener('abort', onParentAbort)
    }
  }
}

async function readTextCapped(res: Response, cap = SEARCH_MAX_BYTES): Promise<string> {
  const reader = res.body?.getReader()
  if (!reader) return Buffer.from(await res.arrayBuffer()).subarray(0, cap).toString('utf8')
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      chunks.push(value)
      total += value.length
      if (total >= cap) {
        await reader.cancel().catch(() => undefined)
        break
      }
    }
  }
  return Buffer.concat(chunks).subarray(0, cap).toString('utf8')
}

function userAgent(): string {
  const ver = typeof app?.getVersion === 'function' ? app.getVersion() : '1.0.0'
  return `Zephyr/${ver} (+https://github.com/Cunninger/deva)`
}

// ── 3. 配置读取与多后端路由决策 ───────────────────────────────────────────────────

export function normalizeSearxngUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return null
  try {
    const u = new URL(trimmed)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString().replace(/\/+$/, '') : null
  } catch {
    return null
  }
}

export function readWebSearchConfig(cfg: Record<string, unknown> = getConfig()): WebSearchConfig {
  const raw = (cfg.webSearch ?? {}) as { provider?: unknown; searxngUrl?: unknown }
  const provider =
    typeof raw.provider === 'string' && (SEARCH_PROVIDERS as readonly string[]).includes(raw.provider)
      ? (raw.provider as SearchProviderId)
      : 'auto'
  return { provider, searxngUrl: typeof raw.searxngUrl === 'string' ? raw.searxngUrl.trim() : '' }
}

export type SearchPlan =
  | { kind: 'api'; provider: KeyedSearchProvider; apiKey: string }
  | { kind: 'searxng'; baseUrl: string }
  | { kind: 'free' }
  | { kind: 'missing-config'; message: string; summary: string }

export async function resolveSearchPlan(
  cfg: WebSearchConfig = readWebSearchConfig(),
  readSecret: (key: string) => Promise<string | null> = getSecret
): Promise<SearchPlan> {
  const en = isEn()
  if (cfg.provider === 'auto') {
    for (const p of KEYED_ORDER) {
      const key = (await readSecret(searchSecretKey(p)))?.trim()
      if (key) return { kind: 'api', provider: p, apiKey: key }
    }
    const baseUrl = normalizeSearxngUrl(cfg.searxngUrl)
    return baseUrl ? { kind: 'searxng', baseUrl } : { kind: 'free' }
  }
  if (cfg.provider === 'searxng') {
    const baseUrl = normalizeSearxngUrl(cfg.searxngUrl)
    if (baseUrl) return { kind: 'searxng', baseUrl }
    return {
      kind: 'missing-config',
      summary: en ? 'Missing SearXNG URL' : '未配置 SearXNG 地址',
      message: en
        ? 'SearXNG is selected as the search provider, but no valid http(s):// instance URL is configured. Set it under Settings › General (or switch Web Search back to Auto).'
        : '当前联网搜索已设为 SearXNG，但尚未填写有效的 http(s):// 实例地址。请在「设置 › 通用」中配置 SearXNG 地址，或切回「自动」。'
    }
  }
  const key = (await readSecret(searchSecretKey(cfg.provider)))?.trim()
  if (key) return { kind: 'api', provider: cfg.provider, apiKey: key }
  const label = PROVIDER_LABELS[cfg.provider]
  return {
    kind: 'missing-config',
    summary: en ? 'Missing API key' : '未配置密钥',
    message: en
      ? `${label} is selected as the search provider, but its API key is not configured. Add the key under Settings › General, or switch Web Search back to Auto.`
      : `当前联网搜索已设为 ${label}，但尚未配置对应的 API 密钥。请在「设置 › 通用」中填写密钥，或切回「自动」。`
  }
}

// ── 4. 结构化 API 后端适配器（Tavily / Bocha / Serper / Brave / SearXNG） ────────

class UpstreamHttpError extends Error {
  readonly status: number
  constructor(provider: string, status: number, detail = '') {
    super(`${provider} HTTP ${status}${detail ? `: ${detail}` : ''}`)
    this.name = 'UpstreamHttpError'
    this.status = status
  }
}

class SearchBlockedError extends Error {
  constructor(source: string, reason: string) {
    super(`${source}: ${reason}`)
    this.name = 'SearchBlockedError'
  }
}

async function fetchJson(
  url: string,
  init: RequestInit,
  label: string,
  fetcher: FetchLike
): Promise<Record<string, unknown>> {
  const res = await fetcher(url, { ...init, headers: { 'user-agent': userAgent(), ...(init.headers ?? {}) } })
  const raw = await readTextCapped(res)
  if (!res.ok) throw new UpstreamHttpError(label, res.status, cleanInlineText(raw).slice(0, 140))
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    throw new Error(isEn() ? `${label} returned invalid JSON` : `${label} 返回了无效的 JSON`)
  }
}

const BOCHA_FRESHNESS: Record<SearchRecency, string> = { day: 'oneDay', week: 'oneWeek', month: 'oneMonth', year: 'oneYear' }
const SERPER_TBS: Record<SearchRecency, string> = { day: 'qdr:d', week: 'qdr:w', month: 'qdr:m', year: 'qdr:y' }
const BRAVE_FRESHNESS: Record<SearchRecency, string> = { day: 'pd', week: 'pw', month: 'pm', year: 'py' }

async function queryTavily(args: NormalizedSearchArgs, apiKey: string, signal: AbortSignal, fetcher: FetchLike): Promise<SearchHit[]> {
  const body: Record<string, unknown> = { query: args.query, max_results: args.maxResults, search_depth: 'basic' }
  if (args.recency) body.time_range = args.recency
  if (args.includeDomains.length) body.include_domains = args.includeDomains
  if (args.excludeDomains.length) body.exclude_domains = args.excludeDomains
  const data = await fetchJson(
    'https://api.tavily.com/search',
    { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }, body: JSON.stringify(body) },
    'Tavily',
    fetcher
  )
  const list = Array.isArray(data.results) ? data.results : []
  return list.flatMap((x) => {
    const r = (x ?? {}) as Record<string, unknown>
    return toHit(r.title, r.url, r.content, r.published_date)
  })
}

async function queryBocha(args: NormalizedSearchArgs, apiKey: string, signal: AbortSignal, fetcher: FetchLike): Promise<SearchHit[]> {
  const body: Record<string, unknown> = {
    query: composeEffectiveQuery(args.query, args.includeDomains, args.excludeDomains),
    count: args.maxResults,
    summary: false,
    ...(args.recency ? { freshness: BOCHA_FRESHNESS[args.recency] } : {})
  }
  const data = await fetchJson(
    'https://api.bochaai.com/v1/web-search',
    { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }, body: JSON.stringify(body) },
    'Bocha',
    fetcher
  )
  const env = (data.data && typeof data.data === 'object' ? data.data : data) as Record<string, unknown>
  const pages = (env.webPages && typeof env.webPages === 'object' ? env.webPages : {}) as { value?: unknown }
  const list = Array.isArray(pages.value) ? pages.value : []
  return list.flatMap((x) => {
    const r = (x ?? {}) as Record<string, unknown>
    return toHit(r.name ?? r.title, r.url, r.snippet ?? r.summary, r.datePublished ?? r.dateLastCrawled)
  })
}

async function querySerper(args: NormalizedSearchArgs, apiKey: string, signal: AbortSignal, fetcher: FetchLike): Promise<SearchHit[]> {
  const body: Record<string, unknown> = {
    q: composeEffectiveQuery(args.query, args.includeDomains, args.excludeDomains),
    num: args.maxResults,
    ...(args.recency ? { tbs: SERPER_TBS[args.recency] } : {})
  }
  const data = await fetchJson(
    'https://google.serper.dev/search',
    { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-api-key': apiKey }, body: JSON.stringify(body) },
    'Serper',
    fetcher
  )
  const list = Array.isArray(data.organic) ? data.organic : Array.isArray(data.news) ? data.news : []
  return list.flatMap((x) => {
    const r = (x ?? {}) as Record<string, unknown>
    return toHit(r.title, r.link ?? r.url, r.snippet, r.date)
  })
}

async function queryBrave(args: NormalizedSearchArgs, apiKey: string, signal: AbortSignal, fetcher: FetchLike): Promise<SearchHit[]> {
  const u = new URL('https://api.search.brave.com/res/v1/web/search')
  u.searchParams.set('q', composeEffectiveQuery(args.query, args.includeDomains, args.excludeDomains))
  u.searchParams.set('count', String(args.maxResults))
  if (args.recency) u.searchParams.set('freshness', BRAVE_FRESHNESS[args.recency])
  const data = await fetchJson(
    u.toString(),
    { method: 'GET', signal, headers: { accept: 'application/json', 'x-subscription-token': apiKey } },
    'Brave Search',
    fetcher
  )
  const web = (data.web && typeof data.web === 'object' ? data.web : {}) as { results?: unknown }
  const list = Array.isArray(web.results) ? web.results : []
  return list.flatMap((x) => {
    const r = (x ?? {}) as Record<string, unknown>
    return toHit(r.title, r.url, r.description, r.age ?? r.page_age)
  })
}

async function querySearxng(args: NormalizedSearchArgs, baseUrl: string, signal: AbortSignal, fetcher: FetchLike): Promise<SearchHit[]> {
  const u = new URL(`${baseUrl}/search`)
  u.searchParams.set('q', composeEffectiveQuery(args.query, args.includeDomains, args.excludeDomains))
  u.searchParams.set('format', 'json')
  if (args.recency) u.searchParams.set('time_range', args.recency)
  const data = await fetchJson(u.toString(), { method: 'GET', signal, headers: { accept: 'application/json' } }, 'SearXNG', fetcher)
  const list = Array.isArray(data.results) ? data.results : []
  return list.flatMap((x) => {
    const r = (x ?? {}) as Record<string, unknown>
    return toHit(r.title, r.url, r.content, r.publishedDate)
  })
}

// ── 5. 免密钥双源网页搜索兜底（Bing 国内版 HTML + DuckDuckGo HTML） ──────────────

function safeCodePoint(cp: number): string {
  if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return ''
  try {
    return String.fromCodePoint(cp)
  } catch {
    return ''
  }
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&reg;/gi, '®')
    .replace(/&copy;/gi, '©')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&amp;/gi, '&')
}

function cleanInlineText(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

function stripTags(html: string): string {
  return cleanInlineText(decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ')))
}

/** 解包 DuckDuckGo 跳转链接（//duckduckgo.com/l/?uddg=...），过滤推广广告链接。 */
export function unwrapDdgUrl(rawHref: string): string | null {
  const href = decodeHtmlEntities(rawHref).trim()
  if (!href) return null
  const full = href.startsWith('//') ? `https:${href}` : href.startsWith('/') ? `https://duckduckgo.com${href}` : href
  try {
    const u = new URL(full)
    if (u.hostname.endsWith('duckduckgo.com')) {
      if (u.pathname === '/y.js' || u.searchParams.has('ad_provider') || u.searchParams.has('ad_domain')) return null
      const target = u.searchParams.get('uddg')
      if (!target) return null
      const parsed = new URL(target)
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null
    }
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}

/** 解包 Bing ck/a 跳转链接中的 u=a1<base64url> 参数，还原真实目标 URL。 */
export function unwrapBingUrl(rawHref: string): string | null {
  const href = decodeHtmlEntities(rawHref).trim()
  if (!href) return null
  try {
    const u = new URL(href, 'https://cn.bing.com')
    if (u.hostname.endsWith('bing.com') && u.pathname.startsWith('/ck/a')) {
      const encoded = u.searchParams.get('u') ?? ''
      if (!encoded.startsWith('a1')) return null
      const b64 = encoded.slice(2).replace(/-/g, '+').replace(/_/g, '/')
      const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4))
      const target = new URL(Buffer.from(b64 + pad, 'base64').toString('utf8').trim())
      return target.protocol === 'http:' || target.protocol === 'https:' ? target.toString() : null
    }
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}

/** 解析 DuckDuckGo 静态 HTML 结果页；命中人机验证挑战时抛 SearchBlockedError（绝不绕过）。 */
export function parseDuckDuckGoHtml(html: string): SearchHit[] {
  if (/anomaly-modal|cc=botnet|challenge-form|g-recaptcha|h-captcha/i.test(html)) {
    throw new SearchBlockedError('DuckDuckGo', isEn() ? 'anti-bot challenge' : '触发反爬验证限制')
  }
  const hits: SearchHit[] = []
  const matches = [...html.matchAll(/<a\b[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)]
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i]
    const start = cur.index ?? 0
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? html.length) : Math.min(html.length, start + 4000)
    const url = unwrapDdgUrl(cur[1])
    const title = stripTags(cur[2])
    if (!url || !title) continue
    const snip = html.slice(start, end).match(/<(?:a|div|span)\b[^>]*class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i)
    hits.push({ title, url, snippet: snip ? stripTags(snip[1]) : '' })
  }
  if (hits.length === 0 && !/\bno-results\b/i.test(html)) {
    throw new SearchBlockedError('DuckDuckGo', isEn() ? 'unrecognized response page' : '未返回有效结果页')
  }
  return hits
}

/** 解析 Bing 国内版静态 HTML 结果页；命中验证码或空壳页时抛 SearchBlockedError（绝不绕过）。 */
export function parseBingHtml(html: string): SearchHit[] {
  if (/id="b_captcha"|class="[^"]*b_captcha|g-recaptcha|cf-turnstile|\/challenge\b/i.test(html)) {
    throw new SearchBlockedError('Bing', isEn() ? 'anti-bot challenge' : '触发反爬验证限制')
  }
  const hits: SearchHit[] = []
  for (const m of html.matchAll(/<li\b[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>([\s\S]*?)<\/li>/gi)) {
    const block = m[1]
    const h2 = block.match(/<h2\b[^>]*>[\s\S]*?<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h2>/i)
    if (!h2) continue
    const url = unwrapBingUrl(h2[1])
    const title = stripTags(h2[2])
    if (!url || !title) continue
    const dt = block.match(/<span\b[^>]*class="[^"]*\bnews_dt\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i)
    const publishedAt = dt ? stripTags(dt[1]) : undefined
    const p = block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i) ?? block.match(/<div\b[^>]*class="[^"]*\bb_caption\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i)
    let snippet = p ? stripTags(p[1]) : ''
    if (publishedAt && snippet.startsWith(publishedAt)) snippet = snippet.slice(publishedAt.length).replace(/^[\s·—-]+/, '').trim()
    hits.push({ title, url, snippet, ...(publishedAt ? { publishedAt } : {}) })
  }
  if (hits.length === 0 && !/\bb_no\b/i.test(html)) {
    throw new SearchBlockedError('Bing', isEn() ? 'JS-gated or empty SERP' : '页面受限或未返回静态结果')
  }
  return hits
}

const DDG_DF: Record<SearchRecency, string> = { day: 'd', week: 'w', month: 'm', year: 'y' }
const BING_EZ: Partial<Record<SearchRecency, string>> = { day: 'ex1:"ez1"', week: 'ex1:"ez2"', month: 'ex1:"ez3"' }

async function fetchFreeHtml(source: 'bing' | 'ddg', args: NormalizedSearchArgs, signal: AbortSignal, fetcher: FetchLike): Promise<SearchHit[]> {
  const q = composeEffectiveQuery(args.query, args.includeDomains, args.excludeDomains)
  const u = new URL(source === 'bing' ? 'https://cn.bing.com/search' : 'https://html.duckduckgo.com/html/')
  u.searchParams.set('q', q)
  if (source === 'bing') {
    u.searchParams.set('count', String(Math.min(args.maxResults, 15)))
    const ez = args.recency ? BING_EZ[args.recency] : undefined
    if (ez) u.searchParams.set('filters', ez)
  } else if (args.recency) {
    u.searchParams.set('df', DDG_DF[args.recency])
  }
  const label = source === 'bing' ? 'Bing' : 'DuckDuckGo'
  const res = await fetcher(u.toString(), {
    method: 'GET',
    signal,
    redirect: 'follow',
    headers: {
      'user-agent': BROWSER_UA,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'accept-language': isEn() ? 'en-US,en;q=0.9' : 'zh-CN,zh;q=0.9,en;q=0.8'
    }
  })
  if (res.status === 202 || res.status === 403 || res.status === 429) throw new SearchBlockedError(label, `HTTP ${res.status}`)
  if (!res.ok) throw new UpstreamHttpError(label, res.status)
  const html = await readTextCapped(res)
  return source === 'bing' ? parseBingHtml(html) : parseDuckDuckGoHtml(html)
}

async function searchFreeWeb(args: NormalizedSearchArgs, parentSignal: AbortSignal | undefined, fetcher: FetchLike): Promise<SearchHit[]> {
  const order: readonly ('bing' | 'ddg')[] = isEn() ? ['ddg', 'bing'] : ['bing', 'ddg']
  const reasons: string[] = []
  for (const src of order) {
    const ctl = withSearchSignal(parentSignal, SEARCH_TIMEOUT_MS)
    try {
      return await fetchFreeHtml(src, args, ctl.signal, fetcher)
    } catch (e) {
      if (ctl.isAborted()) throw e
      reasons.push(ctl.isTimedOut() ? `${src === 'bing' ? 'Bing' : 'DuckDuckGo'} ${isEn() ? 'timed out' : '超时'}` : describeNetError(e))
    } finally {
      ctl.cleanup()
    }
  }
  throw new SearchBlockedError('free-web', reasons.join(isEn() ? '; ' : '；'))
}

// ── 6. 结果清洗、去重格式化与统一工具执行入口 ────────────────────────────────────

function toHit(titleRaw: unknown, urlRaw: unknown, snippetRaw: unknown, dateRaw?: unknown): SearchHit[] {
  const title = typeof titleRaw === 'string' ? stripTags(titleRaw) : ''
  const url = typeof urlRaw === 'string' ? urlRaw.trim() : ''
  if (!title || !/^https?:\/\//i.test(url)) return []
  const snippet = typeof snippetRaw === 'string' ? stripTags(snippetRaw) : ''
  const publishedAt = typeof dateRaw === 'string' && dateRaw.trim() ? cleanInlineText(dateRaw) : undefined
  return [{ title, url, snippet, ...(publishedAt ? { publishedAt } : {}) }]
}

function dedupeAndClamp(hits: readonly SearchHit[], maxResults: number): SearchHit[] {
  const out: SearchHit[] = []
  const seen = new Set<string>()
  for (const h of hits) {
    const key = h.url.replace(/#.*$/, '')
    if (seen.has(key)) continue
    seen.add(key)
    const snippet = h.snippet.length > SNIPPET_MAX_CHARS ? `${h.snippet.slice(0, SNIPPET_MAX_CHARS).trimEnd()}…` : h.snippet
    out.push({ ...h, snippet })
    if (out.length >= maxResults) break
  }
  return out
}

export function formatSearchResults(query: string, rawHits: readonly SearchHit[], maxResults: number, sessionId?: string): ToolResult {
  const en = isEn()
  const hits = dedupeAndClamp(rawHits, maxResults)
  if (hits.length === 0) {
    return {
      content: en ? `No web results found for "${query}".` : `未找到与「${query}」相关的网页结果。`,
      summary: en ? 'No results' : '无结果'
    }
  }
  const header = en
    ? `Search: ${query} (${hits.length} ${hits.length === 1 ? 'result' : 'results'})`
    : `搜索: ${query}（共 ${hits.length} 条结果）`
  const blocks = hits.map((h, idx) => {
    const meta = [h.publishedAt, h.snippet].filter(Boolean).join(' · ')
    return meta ? `${idx + 1}. [${h.title}](${h.url})\n   ${meta}` : `${idx + 1}. [${h.title}](${h.url})`
  })
  return {
    content: spillLongOutput(`${header}\n\n${blocks.join('\n\n')}`, SEARCH_TEXT_MAX, sessionId, 'search'),
    summary: en ? `${hits.length} ${hits.length === 1 ? 'result' : 'results'}` : `${hits.length} 条结果`
  }
}

export interface WebSearchDeps {
  fetcher?: FetchLike
  cfg?: WebSearchConfig
  readSecret?: (key: string) => Promise<string | null>
}

export async function runWebSearch(a: Record<string, unknown>, ctx: ToolContext, deps: WebSearchDeps = {}): Promise<ToolResult> {
  const en = isEn()
  if (ctx.signal?.aborted) {
    return { content: en ? 'Search cancelled.' : '（搜索已中止）', summary: en ? 'Stopped' : '已中止', isError: true }
  }
  const args = normalizeSearchArgs(a)
  if (!args.query) {
    return {
      content: en ? 'Missing required parameter: query' : '缺少有效的 query 搜索关键词参数',
      summary: en ? 'Invalid arguments' : '参数无效',
      isError: true
    }
  }
  const plan = await resolveSearchPlan(deps.cfg ?? readWebSearchConfig(), deps.readSecret ?? getSecret)
  if (plan.kind === 'missing-config') return { content: plan.message, summary: plan.summary, isError: true }
  const fetcher = deps.fetcher ?? httpFetch
  if (plan.kind === 'free') {
    try {
      return formatSearchResults(args.query, await searchFreeWeb(args, ctx.signal, fetcher), args.maxResults, ctx.sessionId)
    } catch (e) {
      if (ctx.signal?.aborted) {
        return { content: en ? 'Search cancelled.' : '（搜索已中止）', summary: en ? 'Stopped' : '已中止', isError: true }
      }
      const detail = e instanceof SearchBlockedError ? e.message.replace(/^free-web:\s*/, '') : describeNetError(e)
      const hint = en
        ? 'Zero-config web search may be rate-limited or blocked on this network. Configure a Tavily, Bocha, Serper, or Brave Search API key under Settings › General for reliable search.'
        : '免配置网页搜索可能受当前网络或搜索引擎频率限制；可在「设置 › 通用」中配置 Tavily、博查 Bocha、Serper 或 Brave Search 的 API 密钥以获得稳定搜索。'
      return {
        content: en ? `Web search failed (${detail}). ${hint}` : `网页搜索未成功（${detail}）。${hint}`,
        summary: en ? 'Search limited' : '搜索受限',
        isError: true
      }
    }
  }
  const ctl = withSearchSignal(ctx.signal, SEARCH_TIMEOUT_MS)
  try {
    const hits =
      plan.kind === 'searxng'
        ? await querySearxng(args, plan.baseUrl, ctl.signal, fetcher)
        : plan.provider === 'tavily'
          ? await queryTavily(args, plan.apiKey, ctl.signal, fetcher)
          : plan.provider === 'bocha'
            ? await queryBocha(args, plan.apiKey, ctl.signal, fetcher)
            : plan.provider === 'serper'
              ? await querySerper(args, plan.apiKey, ctl.signal, fetcher)
              : await queryBrave(args, plan.apiKey, ctl.signal, fetcher)
    return formatSearchResults(args.query, hits, args.maxResults, ctx.sessionId)
  } catch (e) {
    if (ctl.isAborted()) return { content: en ? 'Search cancelled.' : '（搜索已中止）', summary: en ? 'Stopped' : '已中止', isError: true }
    if (ctl.isTimedOut()) {
      return {
        content: en ? `Search timed out (>${SEARCH_TIMEOUT_MS / 1000}s)` : `搜索请求超时（>${SEARCH_TIMEOUT_MS / 1000}s）`,
        summary: en ? 'Timed out' : '超时',
        isError: true
      }
    }
    const summary = e instanceof UpstreamHttpError ? `HTTP ${e.status}` : en ? 'Failed' : '请求失败'
    return { content: en ? `Search failed: ${describeNetError(e)}` : `搜索失败：${describeNetError(e)}`, summary, isError: true }
  } finally {
    ctl.cleanup()
  }
}

export async function webSearchTool(a: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  return runWebSearch(a, ctx)
}
