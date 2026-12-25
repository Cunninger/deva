import { useMemo, useState } from 'react'
import { AlertTriangle, Grid, Maximize2, Minus, Plus, Sun } from 'lucide-react'
import { useI18n } from '../../i18n/i18n'
import { sanitizeSvg, svgToDataUri } from './svg-sanitize'

/**
 * 安全 SVG 预览组件：
 * 1. 先经 sanitizeSvg() 递归剥离 <script>、<foreignObject>、on* 事件属性、SMIL 属性篡改与危险协议 URI；
 * 2. 再转为 data:image/svg+xml 通过 <img> 渲染——叠加上 Chromium 图像级禁脚本沙箱与 CSS 样式作用域隔离，
 *    既零 dangerouslySetInnerHTML，也杜绝 SVG 内部 <style> 或重复 gradient id 污染宿主界面。
 */

export type SvgBgMode = 'auto' | 'light' | 'grid'

export const ZOOM_MIN = 50
export const ZOOM_MAX = 300
export const ZOOM_STEP = 25

export function clampZoom(z: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z))
}

export function SvgPreview({
  code,
  zoom: controlledZoom,
  bgMode: controlledBg,
  compact = false
}: {
  code: string
  zoom?: number
  bgMode?: SvgBgMode
  /** 行内消息块紧凑模式：限制最大高度并在底部/右上提供紧凑缩放与底色切换。 */
  compact?: boolean
}): React.JSX.Element {
  const { t } = useI18n()
  const [innerZoom, setInnerZoom] = useState(100)
  const [innerBg, setInnerBg] = useState<SvgBgMode>('auto')

  const zoom = controlledZoom ?? innerZoom
  const bg = controlledBg ?? innerBg

  const dataUri = useMemo(() => {
    const cleaned = sanitizeSvg(code)
    return cleaned ? svgToDataUri(cleaned) : null
  }, [code])

  if (!dataUri) {
    return (
      <div className="pv-fallback">
        <div className="pv-fallback__banner">
          <AlertTriangle size={13} />
          <span>{t('preview.svgError')}</span>
        </div>
        <pre className="md-code__body">
          <code>{code}</code>
        </pre>
      </div>
    )
  }

  const cycleBg = (): void => {
    setInnerBg((prev) => (prev === 'auto' ? 'light' : prev === 'light' ? 'grid' : 'auto'))
  }

  const bgLabel =
    bg === 'light' ? t('preview.bgLight') : bg === 'grid' ? t('preview.bgGrid') : t('preview.bgAuto')

  return (
    <div className={`pv-stage pv-stage--${bg}${compact ? ' is-compact' : ' is-full'}`}>
      {controlledZoom === undefined && (
        <div className="pv-floating-tools">
          <button
            type="button"
            className="pv-toolbtn"
            title={bgLabel}
            aria-label={bgLabel}
            onClick={cycleBg}
          >
            {bg === 'grid' ? <Grid size={12} /> : <Sun size={12} />}
          </button>
          <button
            type="button"
            className="pv-toolbtn"
            title={t('preview.zoomOut')}
            aria-label={t('preview.zoomOut')}
            disabled={zoom <= ZOOM_MIN}
            onClick={() => setInnerZoom((z) => clampZoom(z - ZOOM_STEP))}
          >
            <Minus size={12} />
          </button>
          <button
            type="button"
            className="pv-toolbtn pv-toolbtn--pct"
            title={t('preview.zoomReset')}
            aria-label={t('preview.zoomReset')}
            onClick={() => setInnerZoom(100)}
          >
            {zoom}%
          </button>
          <button
            type="button"
            className="pv-toolbtn"
            title={t('preview.zoomIn')}
            aria-label={t('preview.zoomIn')}
            disabled={zoom >= ZOOM_MAX}
            onClick={() => setInnerZoom((z) => clampZoom(z + ZOOM_STEP))}
          >
            <Plus size={12} />
          </button>
        </div>
      )}
      <div className="pv-stage__scroll">
        <div
          className="pv-stage__canvas"
          style={{ width: `${zoom}%` }}
        >
          <img
            className="pv-svg__img"
            src={dataUri}
            alt="SVG Preview"
            draggable={false}
          />
        </div>
      </div>
    </div>
  )
}

export function ExpandRightButton({ onClick }: { onClick: () => void }): React.JSX.Element {
  const { t } = useI18n()
  return (
    <button
      type="button"
      className="md-code__copy pv-headbtn"
      title={t('preview.expandRight')}
      aria-label={t('preview.expandRight')}
      onClick={onClick}
    >
      <Maximize2 size={12} />
    </button>
  )
}
