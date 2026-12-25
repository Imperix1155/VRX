import { PLATFORM_SHORT_NAMES, type Platform } from '@shared/types'
import { platformBadgeStyle } from '../utils/platformBadge'

/** The short platform name (VRC / CVR) in a picture's corner. Decoration: the
 *  card's own name says the platform. */
export default function PictureBadge({
  platform,
  inline = false
}: {
  platform: Platform
  /** In the text beside a small picture instead of over a large one. */
  inline?: boolean
}): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={`${
        inline ? 'inline-block shrink-0' : 'absolute left-[var(--space-2)] top-[var(--space-2)]'
      } glass-chip rounded-[9px] border px-[var(--space-2)] py-[var(--space-0-5)] text-[10px] font-bold`}
      style={platformBadgeStyle(platform, 'picture-badge')}
    >
      {PLATFORM_SHORT_NAMES[platform]}
    </span>
  )
}
