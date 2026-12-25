import { isValidElement, memo, useMemo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components, type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { Copy, Check } from 'lucide-react'
import { previewKindOfFence } from '../../../../shared/preview'
import { useI18n } from '../../i18n/i18n'
import { HtmlSandboxFrame } from '../preview/HtmlSandboxFrame'
import { MermaidBlock } from '../preview/MermaidBlock'
import { usePreviewOptional } from '../preview/PreviewContext'
import { ExpandRightButton, SvgPreview } from '../preview/SvgPreview'
import '../preview/preview.css'

/**
 * 助手消息的 Markdown 渲染（GFM + 代码高亮），对齐 DeepSeek/Codex 观感。
 *
 * 安全基线（正文＝LLM 输出，属不可信内容）：
 * - react-markdown 把 AST 直接渲染成 React 元素、**不启用 rehype-raw**，故 Markdown 里的裸
 *   `<script>`/`<img onerror>` 一律当文本转义，天然免疫注入；不使用 dangerouslySetInnerHTML。
 * - 链接 href 由 react-markdown 默认 urlTransform 净化（挡 javascript:/data: 等协议）；这里再
 *   统一加 target=_blank，点击经主进程 setWindowOpenHandler → shell.openExternal 走系统浏览器。
 * - 高亮走 rehype-highlight（纯 JS highlight.js，class 主题），无 WASM、无内联脚本，契合当前 CSP。
 *
 * 性能：本组件按 text memo 化；配合 MessageRow 的 React.memo，流式期间只有「正在生长的那条
 * 消息里正在生长的那个文本块」会重解析，历史消息/同消息内其它块都跳过。
 */

/** 行内代码 vs 围栏代码块的判定：有 language- 类名，或内容含换行（围栏块必含换行；行内代码不含）。 */
function isBlockCode(className: string, children: ReactNode): boolean {
  if (/language-[\w-]+/.test(className)) return true
  return typeof children === 'string' && children.includes('\n')
}

/** 代码块表头的「复制」按钮：复制成功后 1.5 秒内显示「已复制」。时间轴上展开的命令框同用。 */
export function CopyButton({ getText }: { getText: () => string }): React.JSX.Element {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)

  const copy = (): void => {
    const txt = getText()
    if (!txt) return
    void navigator.clipboard
      .writeText(txt)
      .then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      })
      .catch(() => {})
  }

  return (
    <button type="button" className="md-code__copy" onClick={copy}>
      {copied ? <Check size={12} /> : <Copy size={12} />}
      {copied ? t('chat.md.copied') : t('chat.md.copy')}
    </button>
  )
}

/** 从 rehype-highlight 处理后的 React 节点树中无损还原原始代码纯文本。 */
function extractCodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractCodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return extractCodeText(node.props.children)
  return ''
}

let inlinePreviewSeq = 0

/** DeepSeek 式代码块：顶部「语言名 + 预览/复制」条 + 高亮正文或行内图形（Mermaid / SVG）。 */
function CodeBlock({
  lang,
  codeClassName,
  muted,
  children
}: {
  lang?: string
  codeClassName: string
  muted?: boolean
  children: ReactNode
}): React.JSX.Element {
  const { t } = useI18n()
  const codeRef = useRef<HTMLElement>(null)
  const previewCtl = usePreviewOptional()
  const rawCode = useMemo(() => extractCodeText(children).replace(/\n$/, ''), [children])
  const previewKind = muted ? null : previewKindOfFence(lang, rawCode)
  const isInlinePreview =
    previewKind === 'mermaid' || previewKind === 'svg' || previewKind === 'html'
  const [mode, setMode] = useState<'preview' | 'code'>('preview')
  const idRef = useRef<string>('')
  if (!idRef.current) idRef.current = `inline-${++inlinePreviewSeq}`

  const showPreview = isInlinePreview && mode === 'preview'

  const openInRightDrawer = (): void => {
    if (!previewCtl || !previewKind) return
    const title =
      previewKind === 'html' ? 'HTML' : previewKind === 'mermaid' ? 'Mermaid' : 'SVG'
    previewCtl.openPreview({
      id: idRef.current,
      source: 'inline',
      sessionId: previewCtl.currentSessionId,
      kind: previewKind,
      title,
      code: rawCode
    })
  }

  return (
    <div className={`md-code${showPreview ? ' md-code--preview' : ''}`}>
      <div className="md-code__head">
        <span className="md-code__lang">{lang || 'text'}</span>
        <div className="md-code__actions">
          {isInlinePreview && (
            <div className="md-code__seg" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'preview'}
                className={`md-code__segbtn${mode === 'preview' ? ' is-active' : ''}`}
                onClick={() => setMode('preview')}
              >
                {t('preview.tabPreview')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'code'}
                className={`md-code__segbtn${mode === 'code' ? ' is-active' : ''}`}
                onClick={() => setMode('code')}
              >
                {t('preview.tabCode')}
              </button>
            </div>
          )}
          {isInlinePreview && previewCtl && <ExpandRightButton onClick={openInRightDrawer} />}
          <CopyButton getText={() => rawCode || codeRef.current?.textContent || ''} />
        </div>
      </div>
      {showPreview ? (
        previewKind === 'mermaid' ? (
          <MermaidBlock code={rawCode} compact />
        ) : previewKind === 'svg' ? (
          <SvgPreview code={rawCode} compact />
        ) : (
          <HtmlSandboxFrame
            source={{
              mode: 'inline',
              sessionId: previewCtl?.currentSessionId ?? '',
              html: rawCode,
              title: 'HTML'
            }}
            compact
          />
        )
      ) : (
        <pre className="md-code__body">
          <code ref={codeRef} className={codeClassName}>
            {children}
          </code>
        </pre>
      )}
    </div>
  )
}

/** 构建模块级稳定组件覆写表（按 muted 固定两份引用，避免流式重渲染期间卸载内部状态）。 */
function makeComponents(muted: boolean): Components {
  return {
    // 外链统一新窗口 → 主进程 windowOpenHandler 拦下并走系统浏览器；应用内不导航。
    a({ href, children }) {
      return (
        <a href={href} target="_blank" rel="noreferrer noopener">
          {children}
        </a>
      )
    },
    // pre 只用于围栏代码块；这里解包，让 CodeBlock 自带的 pre 不被套两层。
    pre({ children }) {
      return <>{children}</>
    },
    code({ className, children }) {
      const cls = className ?? ''
      const match = /language-([\w-]+)/.exec(cls)
      if (!isBlockCode(cls, children)) {
        return <code className="md-inline">{children}</code>
      }
      return (
        <CodeBlock lang={match?.[1]} codeClassName={cls} muted={muted}>
          {children}
        </CodeBlock>
      )
    }
  }
}

const normalComponents = makeComponents(false)
const mutedComponents = makeComponents(true)

const remarkPlugins: Options['remarkPlugins'] = [remarkGfm]
const rehypePlugins: Options['rehypePlugins'] = [[rehypeHighlight, { ignoreMissing: true }]]

/** 渲染一段 Markdown。muted：思考块用弱化配色（不自动展开行内图表预览）。 */
export const Markdown = memo(function Markdown({
  text,
  muted
}: {
  text: string
  muted?: boolean
}): React.JSX.Element {
  return (
    <div className={muted ? 'md md--muted' : 'md'}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={muted ? mutedComponents : normalComponents}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})
