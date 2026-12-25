import { PLATFORMS, type Platform } from '@shared/types'

/** A copy with VRChat's first, the order of everything that shows one of each
 *  platform (account cards, sign-in tabs, a linked person's accounts). */
export function inPlatformOrder<T extends { platform: Platform }>(items: readonly T[]): T[] {
  return PLATFORMS.flatMap((platform) => items.filter((item) => item.platform === platform))
}
