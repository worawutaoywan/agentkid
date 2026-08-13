/**
 * AGENTKID mark — pixel-identical to Dock / installer (`icons/icon.png`).
 * Do not re-draw as SVG polygons; that drifted into a cat-like silhouette.
 */
import appIcon from '../assets/app-icon.png'

export default function FoxMark({
  size = 56,
  variant = 'app'
}: {
  size?: number
  /** app = framed Dock icon; mark = same art (kept for call-site compat) */
  variant?: 'mark' | 'app'
}) {
  const radius = Math.round(size * 0.22)
  return (
    <img
      src={appIcon}
      width={size}
      height={size}
      alt="AGENTKID"
      draggable={false}
      style={{
        display: 'block',
        width: size,
        height: size,
        borderRadius: variant === 'app' ? radius : 0,
        objectFit: 'cover',
        flexShrink: 0,
        userSelect: 'none',
        pointerEvents: 'none'
      }}
    />
  )
}
