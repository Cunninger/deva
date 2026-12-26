import { useEffect, useState } from 'react'
import { Bell, Check, Lock, QrCode, SquarePlus, Share, RefreshCw } from 'lucide-react'
import { ConnectArt } from './connect-art'
import type { LinkPhase } from './link'
import type { Store } from './App'
import { isIOS, isStandalone } from './push'
import { t } from './strings'
import { prefGet, prefSet, type DeskCred } from './vault'

/** Zephyr 标志（曜石磨砂风翼，同 apps/desktop/build/icon.svg）。 */
const ICON_DATA_URI = 'data:image/jpeg;base64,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'

export function Logo({ size = 72 }: { size?: number }): React.JSX.Element {
  return (
    <img
      className="logo"
      src={ICON_DATA_URI}
      width={size}
      height={size}
      style={{ borderRadius: '22.37%', display: 'block' }}
      alt=""
      aria-hidden
    />
  )
}

/**
 * 首次连接（扫码 / 主屏幕图标首次打开）：连接插图 + 三步。正常一两秒就结束。
 * 初始页与连接过程的样式见对比稿 design/mobile-welcome.html 方案 B。
 */
export function Splash({ computer, phase }: { computer: string; phase: LinkPhase }): React.JSX.Element {
  // 握手回应到达 = 二维码有效且加密已建立（前两项同时完成）；收到 ok = 同步完成。
  const done = phase.kind === 'ready' ? 3 : phase.kind === 'connecting' ? (phase.step === 0 ? 0 : 2) : 0
  const offline = phase.kind === 'offline'
  const items = [t('stepTicket'), t('stepSecure'), t('stepSync')]
  return (
    <div className="state state--art">
      <ConnectArt state={offline ? 'broken' : 'flow'} />
      <h2>
        {offline ? t('offlineTitle', { pc: computer || t('thisComputer') }) : computer ? t('connectingTo', { pc: computer }) : t('connectingTitle')}
      </h2>
      {offline ? (
        <p>{t('offlineHintNoCache')}</p>
      ) : (
        <div className="steps">
          {items.map((label, i) => {
            const ok = done > i
            const now = done === i
            return (
              <div key={i} className={`step${now ? ' is-now' : ''}${ok ? ' is-done' : ''}`}>
                {ok ? (
                  <span className="step__ok">
                    <Check size={13} strokeWidth={3} />
                  </span>
                ) : now ? (
                  <span className="spin spin--lg" />
                ) : (
                  <span className="step__todo" />
                )}
                {label}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** 没有凭证 / 二维码失效 / 被移除 / 版本不对：都只引导去电脑上扫码，不再有输入配对码的页面。 */
export function StatePage({
  kind,
  message,
  onScan,
  others = [],
  onSwitch,
  onForget
}: {
  kind: 'welcome' | 'expired' | 'removed' | 'version'
  message?: string
  onScan: () => void
  others?: DeskCred[]
  onSwitch?: (deskId: string) => void
  onForget?: () => void
}): React.JSX.Element {
  useEffect(() => {
    if (kind === 'removed') onForget?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind])
  const canScan = window.isSecureContext && !!navigator.mediaDevices?.getUserMedia
  const title =
    kind === 'welcome' ? t('welcomeTitle') : kind === 'expired' ? t('expiredTitle') : kind === 'removed' ? t('removedTitle') : t('versionTitle')
  const lead = kind === 'removed' ? t('removedLead') : kind === 'expired' ? t('expiredLead') : kind === 'version' ? message : undefined
  return (
    <div className={`state${kind === 'version' ? '' : ' state--art'}`}>
      {kind === 'version' ? (
        <span className="illus">
          <RefreshCw size={42} strokeWidth={1.5} />
        </span>
      ) : (
        <ConnectArt state={kind === 'welcome' ? 'idle' : 'broken'} />
      )}
      <h2>{title}</h2>
      {lead && <p>{lead}</p>}
      {kind === 'welcome' && (
        <div className="guide">
          {(['guide1', 'guide2', canScan ? 'guide3' : 'guide3Sys'] as const).map((k, i) => (
            <div key={k} className="guide__row">
              <span className="guide__n">{i + 1}</span>
              <span>{emphasize(t(k))}</span>
            </div>
          ))}
        </div>
      )}
      <div className="state__foot">
        {others.map((d) => (
          <button key={d.deskId} className="btn btn--line btn--wide" onClick={() => onSwitch?.(d.deskId)}>
            {t('continueWith', { pc: d.computer || t('thisComputer') })}
          </button>
        ))}
        {kind === 'version' ? (
          <button className="btn btn--primary btn--wide" onClick={() => location.reload()}>
            <RefreshCw size={18} />
            {t('ok')}
          </button>
        ) : (
          canScan ? (
            <button className="btn btn--primary btn--wide" onClick={onScan}>
              <QrCode size={19} />
              {t('scanNow')}
            </button>
          ) : (
            // 二维码失效 / 被移除：说明里只写了去哪扫，这里补一句用什么扫（初始页的第 3 步已经写了）。
            kind !== 'welcome' && <span className="state__e2e">{t('scanSysHint')}</span>
          )
        )}
        {kind === 'welcome' && (
          <span className="state__e2e">
            <Lock size={13} />
            {t('e2eNote')}
          </span>
        )}
      </div>
    </div>
  )
}

/** 文案里「」括起来的词加粗（界面上的入口名）。 */
function emphasize(text: string): React.ReactNode {
  return text.split(/(「[^」]*」)/).map((part, i) => (part.startsWith('「') ? <b key={i}>{part}</b> : part))
}

/**
 * 标题后面的连接状态：断线重连中 / 电脑不在线，连接正常时什么都不显示。
 * 只占标题行、不插在内容上方：切到别的应用再回来会断线重连，插进来的提示会让列表和消息上下跳。
 * 同步时间在抽屉里（drawer.tsx）。
 */
export function LinkStatus({ store }: { store: Store }): React.JSX.Element | null {
  const [late, setLate] = useState(false)
  const connecting = store.phase.kind === 'connecting'
  // 断线重连：两秒内恢复的不打扰。
  useEffect(() => {
    if (!connecting) return setLate(false)
    const id = window.setTimeout(() => setLate(true), 2000)
    return () => window.clearTimeout(id)
  }, [connecting])
  if (store.phase.kind === 'offline') return <span className="tb__st">· {t('pcOffline')}</span>
  if (connecting && late && store.syncedAt)
    return (
      <span className="tb__st">
        <span className="spin" />
        {t('reconnectingShort')}
      </span>
    )
  return null
}

const TIP_KEY = 'installTipAt'
const TIP_SNOOZE_MS = 7 * 24 * 3600_000

/** 首次在浏览器里打开：列表顶部提示添加到主屏幕（以后再说 = 一周内不再提示）。 */
export function InstallTip({ store }: { store: Store }): React.JSX.Element | null {
  const [hidden, setHidden] = useState(() => Date.now() - Number(prefGet(TIP_KEY) ?? 0) < TIP_SNOOZE_MS)
  const mobile = isIOS() || /Android/.test(navigator.userAgent)
  if (hidden || store.installed || isStandalone() || !mobile || !window.isSecureContext || !store.ready) return null
  const later = (): void => {
    prefSet(TIP_KEY, String(Date.now()))
    setHidden(true)
  }
  return (
    <div className="tip">
      <div className="tip__t">
        <Logo size={44} />
        <span className="tip__k">
          <b>{t('installTitle')}</b>
          <span>{t('installLead')}</span>
        </span>
      </div>
      <div className="tip__btns">
        <button className="btn" onClick={later}>
          {t('later')}
        </button>
        <button
          className="btn btn--primary"
          onClick={() => (store.nativeInstall ? void store.nativeInstall() : store.setOverlay('install'))}
        >
          {store.nativeInstall ? t('installAdd') : t('installHow')}
        </button>
      </div>
    </div>
  )
}

/**
 * 添加到主屏幕的步骤。打开时向电脑要一张安装票据写进地址：主屏幕图标保存的就是这个地址，
 * 首次从主屏幕打开时用它换自己的凭证（iOS 上主屏幕应用与 Safari 的存储可能不互通），不用再扫码。
 */
export function InstallSheet({ store, onClose }: { store: Store; onClose: () => void }): React.JSX.Element {
  useEffect(() => {
    let alive = true
    void store.link?.installTicket().then((ticket) => {
      if (!alive || !ticket) return
      const q = new URLSearchParams({ d: store.deskId, i: ticket, n: store.computer })
      history.replaceState(history.state, '', `${location.pathname}${location.search}#${q}`)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const ios = isIOS()
  return (
    <div className="dim" onClick={onClose}>
      <div className="sheet sheet--float" onClick={(e) => e.stopPropagation()}>
        <div className="sheet__t">
          <b>{t('installSheetTitle')}</b>
          <span>{t('installSheetSub')}</span>
        </div>
        {ios ? (
          <div className="how">
            <div className="how__s">
              <span className="how__n">1</span>
              {t('installIos1')}
              <span className="kbd">
                <Share size={16} />
                {t('installIosShare')}
              </span>
            </div>
            <div className="how__s">
              <span className="how__n">2</span>
              {t('installIos2')}
              <span className="kbd">
                <SquarePlus size={16} />
                {t('installIosAdd')}
              </span>
            </div>
            <div className="how__s">
              <span className="how__n">3</span>
              {t('installIos3')}
            </div>
          </div>
        ) : (
          <div className="how">
            <div className="how__s">{t('installAndroid')}</div>
          </div>
        )}
        <div className="how__note">{t('installNote')}</div>
        <div className="sheet__btns">
          <button className="btn btn--ghost btn--wide" onClick={onClose}>
            {t('close')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** 通知权限：先在应用里说明用途，点「允许通知」才弹系统授权框（直接弹容易被拒，拒了就不能再问）。 */
export function NotifySheet({ store, onClose }: { store: Store; onClose: () => void }): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  return (
    <div className="dim" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="state state--sheet">
          <span className="illus illus--accent">
            <Bell size={40} strokeWidth={1.5} />
          </span>
          <h2>{t('notifyTitle')}</h2>
          <p>{t('notifyLead')}</p>
        </div>
        <div className="sheet__btns">
          <button
            className="btn btn--primary btn--wide"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              await store.enableNotify()
              setBusy(false)
              onClose()
            }}
          >
            {t('notifyAllow')}
          </button>
          <button className="btn btn--ghost btn--wide" onClick={onClose}>
            {t('notifyNotNow')}
          </button>
        </div>
      </div>
    </div>
  )
}
