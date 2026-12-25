import type { Platform } from '@shared/types'

/** A platform badge's colors; `picture-badge` has the denser fill one needs to
 *  stay readable on top of a picture. */
export function platformBadgeStyle(
  platform: Platform,
  kind: 'badge' | 'picture-badge' = 'badge'
): React.CSSProperties {
  const token = platform === 'vrchat' ? '--plat-vrc' : '--plat-cvr'
  return {
    color: `var(${token}-badge-text)`,
    borderColor: `var(${token}-badge-border)`,
    background: `var(${token}-${kind}-bg)`
  }
}
