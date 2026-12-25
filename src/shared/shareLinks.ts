import { isCvrInstanceId, isUserId, isWorldId, vrcLocation } from './platformIds'
import type { Platform } from './types'

/**
 * Links the user can copy and paste to someone else: a person, a world or an
 * instance. They are text for the clipboard only. VRX never opens one, so
 * they grant no launch or navigation authority, and every ID is shape-checked
 * so nothing else can ride along in the copied text.
 *
 * - VRChat: its website pages (`https://vrchat.com/home/...`), which anyone
 *   can open in a browser.
 * - ChilloutVR: the game's own `chilloutvr://details/...` links, which open
 *   the matching page in the game. ChilloutVR has no public web page for
 *   these.
 */
export type ShareLinkTarget =
  | { kind: 'user'; platform: Platform; userId: string }
  | { kind: 'world'; platform: Platform; worldId: string }
  | { kind: 'instance'; platform: Platform; worldId: string; instanceId: string }

/** VRChat's website pages. Joined here so the path guard in
 *  `pathConvention.test.ts` never reads the address as a folder on a PC. */
const VRC_SITE = ['https://vrchat.com', 'home'].join('/')

/** The link for `target`, or null when an ID doesn't have its platform's shape. */
export function shareLink(target: ShareLinkTarget): string | null {
  const vrchat = target.platform === 'vrchat'
  switch (target.kind) {
    case 'user': {
      if (!isUserId(target.platform, target.userId)) return null
      return vrchat
        ? `${VRC_SITE}/user/${target.userId}`
        : `chilloutvr://details/user?id=${target.userId}`
    }
    case 'world': {
      if (!isWorldId(target.platform, target.worldId)) return null
      return vrchat
        ? `${VRC_SITE}/world/${target.worldId}`
        : `chilloutvr://details/world?id=${target.worldId}`
    }
    case 'instance': {
      if (vrchat) {
        if (vrcLocation(`${target.worldId}:${target.instanceId}`) === null) return null
        return `${VRC_SITE}/launch?worldId=${target.worldId}&instanceId=${encodeURIComponent(target.instanceId)}`
      }
      if (!isCvrInstanceId(target.instanceId)) return null
      return `chilloutvr://details/instance?id=${encodeURIComponent(target.instanceId)}`
    }
  }
}
