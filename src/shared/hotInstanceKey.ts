import type { Friend, InstanceInfo, Platform, PresenceState } from '@shared/types'

/**
 * Who counts toward a hot instance, and which instance that is. The main
 * process (`FriendMoves`, for the alert) and the Dashboard (`getHotInstances`)
 * share these, so an alert and a card never disagree (VRX-237).
 */

/** What `isWorldHidden` reads. A full `Friend` has it all. */
export interface HotVisibilityView {
  platform: Platform
  presence: { state: PresenceState }
  status: Friend['status']
}

/** What `isHotInstanceMember` reads. */
export interface HotMembershipView extends HotVisibilityView {
  instance: Pick<InstanceInfo, 'instanceId'> | null
}

/**
 * Whether a friend hides where they are: Ask Me and Do Not Disturb do (owner,
 * VRX-69). VRChat only, ChilloutVR has no status, and only while in a world: an
 * offline friend with an old status has no world to hide.
 */
export function isWorldHidden(friend: HotVisibilityView): boolean {
  return (
    friend.presence.state === 'in-game' &&
    friend.platform === 'vrchat' &&
    (friend.status === 'ask-me' || friend.status === 'dnd')
  )
}

/**
 * Whether a friend counts toward a hot instance: in a world, in a known
 * instance, and not hiding it. Friends who hide where they are do not exist for
 * the whole feature (owner, 2026-08-01): never counted, named or shown.
 * The state is asked too, because an offline friend can keep an old instance.
 */
export function isHotInstanceMember(friend: HotMembershipView): boolean {
  return friend.presence.state === 'in-game' && friend.instance !== null && !isWorldHidden(friend)
}

/**
 * Which instance this is. Hot means friends in the SAME instance (owner,
 * 2026-08-01), never the same world or the same kind of access.
 *
 * VRChat's instance id is only unique inside its world. ChilloutVR's is unique
 * by itself, and the world's id arrives later, so it takes no part there. Keys
 * of the two platforms can be equal: callers keep the platforms apart.
 */
export function hotInstanceKey(
  platform: Platform,
  { worldId, instanceId }: Pick<InstanceInfo, 'worldId' | 'instanceId'>
): string {
  return platform === 'vrchat' ? `${worldId}\u0000${instanceId}` : instanceId
}
