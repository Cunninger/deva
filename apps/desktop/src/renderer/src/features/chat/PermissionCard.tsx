/**
 * 工具操作授权确认卡与时间轴已决回执节点。
 *
 * 未决态作为醒目卡片置于对话流（或主对话末尾成员/后台子智能体等待胶囊）中，展示工具类型、目标路径或命令代码框、
 * 工作区外警示与子智能体来源，提供「拒绝 / 本会话始终允许 / 允许一次」三态操作；
 * 一旦任意端做出决定或回合中止，状态收敛为 decided 并自动折入时间轴（TimelinePerm），重启会话不留僵尸按钮。
 */
import {
  AlertTriangle,
  Bot,
  Brain,
  FilePen,
  FilePlus,
  Globe,
  Plug,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  XCircle,
  type LucideIcon
} from 'lucide-react'
import type { PermDecision } from '../../../../shared/chat-protocol'
import { useI18n } from '../../i18n/i18n'
import { useChatActions, type ChatBlock } from '../../store/chat'
import './permission-card.css'

type PermBlock = Extract<ChatBlock, { kind: 'perm' }>

const KNOWN_TOOLS: Record<string, LucideIcon> = {
  write_file: FilePlus,
  edit_file: FilePen,
  run_command: SquareTerminal,
  browser: Globe,
  memory_write: Brain,
  memory_delete: Brain,
  create_skill: Sparkles,
  create_mcp: Plug
}

function permToolLabel(toolName: string, t: (key: string) => string): string {
  if (toolName in KNOWN_TOOLS) return t(`chat.perm.tools.${toolName}`)
  return `${t('chat.perm.tools.mcp')} · ${toolName}`
}

function targetPreview(block: PermBlock): string {
  if (block.target && block.target.trim()) return block.target.trim()
  const a = (block.args ?? {}) as Record<string, unknown>
  for (const k of ['command', 'path', 'url', 'name', 'id']) {
    if (typeof a[k] === 'string' && (a[k] as string).trim()) return (a[k] as string).trim()
  }
  return ''
}

function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 96 ? `${flat.slice(0, 96)}…` : flat
}

export function PermissionCard({
  block,
  onRespond,
  bare,
  extra
}: {
  block: PermBlock
  onRespond?: (key: string, decision: PermDecision) => void
  bare?: boolean
  extra?: React.ReactNode
}): React.JSX.Element {
  const { t } = useI18n()
  const { respondPermission } = useChatActions()
  const respond = onRespond ?? ((key: string, d: PermDecision) => respondPermission(key, d))
  const decided = block.decided
  const ok = decided === 'allow' || decided === 'always'
  const ToolIcon = KNOWN_TOOLS[block.toolName] ?? Plug
  const toolLabel = permToolLabel(block.toolName, t)
  const preview = targetPreview(block)
  const isCmd = block.toolName === 'run_command'
  const agentName = block.agent
    ? block.agent.toLowerCase() === 'fork'
      ? t('chat.subagent.fork')
      : block.agent
    : ''

  return (
    <div
      className={`perm-card${bare && !decided ? ' is-bare' : ''}${decided ? ' is-decided' : ''}${
        ok ? ' is-ok' : ''
      }`}
    >
      {!(bare && !decided) && (
        <div className="perm-card__head">
          {ok ? (
            <ShieldCheck size={15} className="perm-card__icon" />
          ) : (
            <ShieldAlert size={15} className="perm-card__icon" />
          )}
          <span className="perm-card__title">{t('chat.perm.cardTitle')}</span>
          {decided && (
            <span className={`perm-card__badge${ok ? ' perm-card__badge--ok' : ''}`}>
              {t(`chat.perm.decided.${decided}`)}
            </span>
          )}
        </div>
      )}

      <div className="perm-card__meta">
        <span className="perm-card__tool">
          <ToolIcon size={14} className="perm-card__tool-icon" />
          <span>{toolLabel}</span>
        </span>
        {agentName && (
          <span className="perm-card__tag">
            <Bot size={12} />
            <span>{t('chat.perm.subagentFrom').replace('{name}', agentName)}</span>
          </span>
        )}
        {block.outsideWorkspace && (
          <span className="perm-card__warn">
            <AlertTriangle size={12} />
            <span>{t('chat.perm.outsideWorkspace')}</span>
          </span>
        )}
      </div>

      {preview &&
        (isCmd ? (
          <pre className="perm-card__cmd">
            <code>{preview}</code>
          </pre>
        ) : (
          <div className="perm-card__target">
            <code>{preview}</code>
          </div>
        ))}

      {!decided && block.outsideWorkspace && (
        <div className="perm-card__outside-hint">{t('chat.perm.outsideHint')}</div>
      )}

      {!decided && (
        <div className="perm-card__actions">
          <span className="perm-card__actions-start">
            <button type="button" className="btn btn--sm" onClick={() => respond(block.key, 'deny')}>
              {t('chat.perm.deny')}
            </button>
            {extra}
          </span>
          <span className="perm-card__actions-end">
            <button type="button" className="btn btn--sm" onClick={() => respond(block.key, 'always')}>
              {t('chat.perm.allowSession')}
            </button>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => respond(block.key, 'allow')}
            >
              <ShieldCheck size={14} />
              {t('chat.perm.allowOnce')}
            </button>
          </span>
        </div>
      )}
    </div>
  )
}

export function TimelinePerm({ block }: { block: PermBlock }): React.JSX.Element {
  const { t } = useI18n()
  const decision = block.decided ?? 'cancelled'
  const ok = decision === 'allow' || decision === 'always'
  const denied = decision === 'deny'
  const preview = targetPreview(block)
  return (
    <li className={`tl__item${denied ? ' is-err' : ''}`}>
      <span className="tl__node">{ok ? <ShieldCheck size={14} /> : <XCircle size={14} />}</span>
      <div className="tl__main">
        <div className="tl__line" title={preview || undefined}>
          <span className="tl__text">
            <span className="tl__verb">{t(`chat.perm.decided.${decision}`)}</span>
            <span>{permToolLabel(block.toolName, t)}</span>
            {preview && <code className="tl__obj">{oneLine(preview)}</code>}
          </span>
        </div>
      </div>
    </li>
  )
}
