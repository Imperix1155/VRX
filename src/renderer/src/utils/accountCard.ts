import type { Platform } from '@shared/types'

/** How a platform colors its account surfaces: the pane, a focused field's
 *  ring, and its own action (Connect, Save). */
export const ACCOUNT_CARD_CONFIG: Record<
  Platform,
  { tintClass: string; focusClass: string; actionClass: string }
> = {
  vrchat: {
    tintClass: 'tint-vrc',
    focusClass: 'focus:ring-[var(--vrc)]',
    actionClass:
      'border-[var(--vrc)] bg-[color-mix(in_srgb,var(--vrc)_16%,transparent)] text-[var(--plat-vrc-word)]'
  },
  chilloutvr: {
    tintClass: 'tint-cvr',
    focusClass: 'focus:ring-[var(--cvr)]',
    actionClass:
      'border-[var(--cvr)] bg-[color-mix(in_srgb,var(--cvr)_16%,transparent)] text-[var(--plat-cvr-word)]'
  }
}
