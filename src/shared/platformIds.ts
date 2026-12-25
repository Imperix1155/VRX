/**
 * What an id looks like on each platform. A shape check only: it keeps anything
 * else out of a request path or a link, and says nothing about whether VRX may
 * act on what the id names. Main decides that from its own records.
 *
 * ⚠️ Pure values, bundled into the sandboxed renderer.
 */
import type { Platform } from './types'

const GUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

/** VRChat puts a prefix before the GUID. ChilloutVR uses the GUID alone. */
function guidCheck(vrcPrefix: string) {
  const shape: Record<Platform, RegExp> = {
    vrchat: new RegExp(`^${vrcPrefix}_${GUID}$`, 'i'),
    chilloutvr: new RegExp(`^${GUID}$`, 'i')
  }
  return (platform: Platform, value: unknown): value is string =>
    typeof value === 'string' && shape[platform].test(value)
}

export const isWorldId = guidCheck('wrld')
export const isAvatarId = guidCheck('avtr')
export const isGroupId = guidCheck('grp')

const isUserGuid = guidCheck('usr')
/** Some early VRChat accounts keep a short id of plain letters and digits. */
const VRC_LEGACY_USER_ID = /^[A-Za-z0-9]{6,32}$/

export function isUserId(platform: Platform, value: unknown): value is string {
  if (isUserGuid(platform, value)) return true
  return platform === 'vrchat' && typeof value === 'string' && VRC_LEGACY_USER_ID.test(value)
}

/**
 * A ChilloutVR user id the way VRX keeps it, trimmed and in lower case, or null
 * for anything else. The friends list, the live connection and invites write
 * the same person in different ways.
 */
export function cvrUserId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const id = value.trim().toLowerCase()
  return isUserId('chilloutvr', id) ? id : null
}

const CVR_INSTANCE_ID = /^i\+[0-9a-f]{16}-[0-9a-f]{6}-[0-9a-f]{6}-[0-9a-f]{8}$/i

export function isCvrInstanceId(value: unknown): value is string {
  return typeof value === 'string' && CVR_INSTANCE_ID.test(value)
}

/** The instance part keeps VRChat's `~tag(value)` endings. */
const VRC_LOCATION = /^(wrld_[A-Za-z0-9_-]{1,128}):([A-Za-z0-9][A-Za-z0-9_~().-]{0,767})$/

/**
 * The two halves of a VRChat location (`wrld_…:12345~region(eu)`), or null when
 * it is not one. Holds nothing that means something else in a path or a link.
 */
export function vrcLocation(value: unknown): { worldId: string; instanceId: string } | null {
  const match = typeof value === 'string' ? VRC_LOCATION.exec(value) : null
  return match?.[1] && match[2] ? { worldId: match[1], instanceId: match[2] } : null
}
