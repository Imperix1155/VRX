import type { Platform } from '@shared/types'

/** A platform's own word in the top bar, which stands on the background picture. */
export const PLATFORM_WORD_COLORS: Record<Platform, string> = {
  vrchat: 'var(--plat-vrc-word)',
  chilloutvr: 'var(--plat-cvr-word)'
}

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
