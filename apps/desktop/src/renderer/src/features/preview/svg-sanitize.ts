/**
 * 严格 SVG 净化器（零外部依赖，兼容浏览器 DOMParser 与纯 Node 环境）。
 *
 * 目标：允许模型生成的矢量图、流程图与 CSS/SMIL 几何动画正常展示，
 * 同时 100% 剥离脚本、外部框架嵌入、事件属性、危险协议 URI 与 SMIL 属性篡改载荷。
 */

const FORBIDDEN_TAGS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'meta',
  'base',
  'audio',
  'video',
  'portal',
  'link'
])

const URI_ATTRS = new Set([
  'href',
  'xlink:href',
  'src',
  'action',
  'formaction',
  'data',
  'poster',
  'to',
  'from',
  'values'
])

const SMIL_TAGS = new Set(['set', 'animate', 'animatetransform', 'animatemotion', 'animatecolor'])

/** 先解码 HTML 字符实体（必须在按 SMIL 分号切分之前执行，防止实体尾部分号截断协议词）。 */
function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
      const cp = parseInt(hex, 16)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#([0-9]+);?/g, (_m, dec: string) => {
      const cp = parseInt(dec, 10)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&colon;?/gi, ':')
    .replace(/&tab;?/gi, '')
    .replace(/&newline;?/gi, '')
}

/** 解码实体并剥离空白/控制字符，还原攻击者真实协议前缀。 */
function normalizeForProtocolCheck(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/[\x00-\x20\u00ad\ufeff]+/g, '')
    .toLowerCase()
}

/** 判定属性值是否含有可执行或嵌套脚本类危险协议。 */
export function isDangerousUri(value: string): boolean {
  // 先解码字符实体，再支持 SMIL values 属性的分号分隔多段检查
  const decoded = decodeHtmlEntities(value)
  for (const part of decoded.split(';')) {
    const norm = part.replace(/[\x00-\x20\u00ad\ufeff]+/g, '').toLowerCase()
    if (
      norm.startsWith('javascript:') ||
      norm.startsWith('vbscript:') ||
      norm.startsWith('data:text/html') ||
      norm.startsWith('data:application/xhtml') ||
      norm.startsWith('data:text/javascript') ||
      norm.startsWith('data:application/javascript') ||
      norm.startsWith('data:image/svg+xml')
    ) {
      return true
    }
    // url(javascript:...) 形式（如 filter / fill / clip-path）
    const urlMatch = /url\((['"]?)(.*?)\1\)/.exec(norm)
    if (urlMatch) {
      const inner = urlMatch[2]
      if (
        inner.startsWith('javascript:') ||
        inner.startsWith('vbscript:') ||
        inner.startsWith('data:text/html') ||
        inner.startsWith('data:image/svg+xml')
      ) {
        return true
      }
    }
  }
  return false
}

function cleanCssText(css: string): string {
  return css
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/@import\b[^;{}]*/gi, '')
    .replace(/url\s*\(([^)]*)\)/gi, (full, inner: string) => {
      const unquoted = inner.trim().replace(/^['"]|['"]$/g, '')
      return isDangerousUri(unquoted) ? 'none' : full
    })
}

/** 第一层：独立于 DOM 的词法级清洗（拦截 DOCTYPE/ENTITY XXE、高危标签、on* 属性与危险 URI）。 */
function lexicalCleanSvg(input: string): string | null {
  if (!input || typeof input !== 'string') return null
  // 剥离 XML 声明与 DOCTYPE / ENTITY（阻断自定义实体展开绕过）
  let s = input
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?(?:\[[\s\S]*?\])?\s*>/gi, '')
    .replace(/<!ENTITY[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim()

  const startMatch = /<svg(?=[\s/>])/i.exec(s)
  if (!startMatch) return null
  s = s.slice(startMatch.index)
  const lastClose = s.toLowerCase().lastIndexOf('</svg>')
  if (lastClose >= 0) {
    s = s.slice(0, lastClose + 6)
  } else if (!/\/>\s*$/.test(s)) {
    return null
  }

  // 循环剥离成对、自闭合高危标签以及嵌套畸形标签留下的未闭合残片（如 <scr<script>ipt>），直到稳定
  const tagAlternation = [...FORBIDDEN_TAGS].join('|')
  const pairedRe = new RegExp(`<(${tagAlternation})(?=[\\s/>])[\\s\\S]*?<\\/\\1\\s*>`, 'gi')
  const singleRe = new RegExp(`<\\/?(${tagAlternation})(?=[\\s/>])[^>]*>`, 'gi')
  let prev = ''
  while (s !== prev) {
    prev = s
    s = s.replace(pairedRe, '').replace(singleRe, '').replace(/<[^<>]*(?=<)/g, '')
  }

  // 清洗 <style> 内联样式块中的危险表达式
  s = s.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (_m, open: string, body: string, close: string) => {
    return `${open}${cleanCssText(body)}${close}`
  })

  // 逐标签清洗属性：剥离 on*、SMIL 危险 attributeName、危险 URI 与危险内联 style
  s = s.replace(/<([a-zA-Z][\w:-]*)(\s[^<>]*?)?(\/?)>/g, (full, rawTag: string, rawAttrs: string | undefined, selfClose: string) => {
    const tagLower = rawTag.toLowerCase().replace(/^.*:/, '')
    if (FORBIDDEN_TAGS.has(tagLower)) return ''
    if (!rawAttrs) return full

    let dropWholeTag = false
    const attrRe = /([a-zA-Z_:][\w:.-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
    const kept: string[] = []
    let m: RegExpExecArray | null
    while ((m = attrRe.exec(rawAttrs)) !== null) {
      const attrName = m[1]
      const nameLower = attrName.toLowerCase()
      const localLower = nameLower.replace(/^.*:/, '')
      const val = m[2] ?? m[3] ?? m[4] ?? ''

      // 1. 剥离一切 on* 事件处理器
      if (nameLower.startsWith('on') || localLower.startsWith('on')) continue

      // 2. 拦截 SMIL <set>/<animate> 动态改写 on* 或危险链接属性
      if (SMIL_TAGS.has(tagLower) && localLower === 'attributename') {
        const targetAttr = normalizeForProtocolCheck(val).replace(/^.*:/, '')
        if (targetAttr.startsWith('on') || targetAttr === 'href') {
          dropWholeTag = true
          break
        }
      }

      // 3. 拦截危险 URI（含 url(javascript:...)）
      if (URI_ATTRS.has(nameLower) || URI_ATTRS.has(localLower) || isDangerousUri(val)) {
        if (isDangerousUri(val)) continue
      }

      // 4. 净化 style 属性
      if (localLower === 'style') {
        const cleanedStyle = cleanCssText(val)
        kept.push(`${attrName}="${cleanedStyle.replace(/"/g, '&quot;')}"`)
        continue
      }

      if (m[2] !== undefined) kept.push(`${attrName}="${m[2]}"`)
      else if (m[3] !== undefined) kept.push(`${attrName}='${m[3]}'`)
      else if (m[4] !== undefined) kept.push(`${attrName}="${m[4].replace(/"/g, '&quot;')}"`)
      else kept.push(attrName)
    }

    if (dropWholeTag) return ''
    const joined = kept.length > 0 ? ` ${kept.join(' ')}` : ''
    return `<${rawTag}${joined}${selfClose}>`
  })

  return /^<svg(?=[\s/>])/i.test(s.trim()) ? s.trim() : null
}

/** 第二层：浏览器端真实 XML/SVG DOM 树二次遍历净化（确保序列化输出为严格良构的干净 SVG）。 */
function domCleanSvg(lexicallyCleaned: string): string | null {
  if (typeof DOMParser === 'undefined' || typeof XMLSerializer === 'undefined') {
    return lexicallyCleaned
  }
  const parser = new DOMParser()
  const doc = parser.parseFromString(lexicallyCleaned, 'image/svg+xml')
  if (doc.querySelector('parsererror')) return null
  const root = doc.documentElement
  if (!root || root.localName.toLowerCase() !== 'svg') return null

  const cleanElement = (el: Element): void => {
    const tag = el.localName.toLowerCase()
    if (FORBIDDEN_TAGS.has(tag)) {
      el.remove()
      return
    }
    if (tag === 'style' && el.textContent) {
      el.textContent = cleanCssText(el.textContent)
    }

    for (const attr of Array.from(el.attributes)) {
      const nameLower = attr.name.toLowerCase()
      const localLower = attr.localName.toLowerCase()
      const val = attr.value

      if (nameLower.startsWith('on') || localLower.startsWith('on')) {
        el.removeAttributeNode(attr)
        continue
      }
      if (SMIL_TAGS.has(tag) && localLower === 'attributename') {
        const targetAttr = normalizeForProtocolCheck(val).replace(/^.*:/, '')
        if (targetAttr.startsWith('on') || targetAttr === 'href') {
          el.remove()
          return
        }
      }
      if (isDangerousUri(val)) {
        el.removeAttributeNode(attr)
        continue
      }
      if (localLower === 'style') {
        el.setAttribute(attr.name, cleanCssText(val))
      }
    }

    for (const child of Array.from(el.children)) {
      cleanElement(child)
    }
  }

  cleanElement(root)
  if (!doc.documentElement || doc.documentElement.localName.toLowerCase() !== 'svg') return null
  return new XMLSerializer().serializeToString(doc.documentElement)
}

function ensureSvgNamespaces(svg: string): string {
  return svg.replace(/^<svg\b([^>]*)>/i, (_full, attrs: string) => {
    let nextAttrs = attrs
    if (!/\bxmlns\s*=/i.test(nextAttrs)) {
      nextAttrs = ` xmlns="http://www.w3.org/2000/svg"${nextAttrs}`
    }
    if (/\bxlink:/i.test(svg) && !/\bxmlns:xlink\s*=/i.test(nextAttrs)) {
      nextAttrs = ` xmlns:xlink="http://www.w3.org/1999/xlink"${nextAttrs}`
    }
    return `<svg${nextAttrs}>`
  })
}

/** 净化一段不可信 SVG 源码；若非合法 SVG 则返回 null。 */
export function sanitizeSvg(raw: string): string | null {
  const firstPass = lexicalCleanSvg(raw)
  if (!firstPass) return null
  const withNs = ensureSvgNamespaces(firstPass)
  const domCleaned = domCleanSvg(withNs)
  return domCleaned ? ensureSvgNamespaces(domCleaned) : null
}

/** 将已净化的 SVG 转为可在 <img> 中二次隔离渲染的 data URI。 */
export function svgToDataUri(sanitizedSvg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sanitizedSvg)}`
}
