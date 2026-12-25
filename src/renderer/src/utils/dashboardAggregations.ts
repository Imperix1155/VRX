/**
 * Pure aggregation helpers for the §9 Dashboard view (VRX-169).
 *
 * These functions work on an array of Friend objects from both platforms.
 * No React, no i18n — pure TS so they're unit-testable in plain Vitest.
 */
import type { DashboardSection, Friend, InstanceInfo, Platform } from '@shared/types'
import { hotInstanceKey, isHotInstanceMember } from '@shared/hotInstanceKey'
import { policySpaceFor, type PolicySpace } from './instancePolicySpace'

// ─── Stats ────────────────────────────────────────────────────────────────────

export interface DashboardStats {
  /** Friends whose presence.state is 'active' or 'in-game' (= online). */
  onlineCount: number
  /** Friends whose presence.state is 'in-game'. */
  inGameCount: number
  /** Number of distinct hot instances (exact-instance groups ≥ threshold). */
  hotCount: number
}

/**
 * Derives the three stat-card numbers from a merged friends list.
 * `hotCount` depends on `getHotInstances` so callers can pass the already-
 * computed list (avoids a second groupBy pass).
 */
export function getDashboardStats(friends: Friend[], hotInstancesCount: number): DashboardStats {
  let onlineCount = 0
  let inGameCount = 0

  for (const f of friends) {
    const state = f.presence.state
    if (state === 'active' || state === 'in-game') onlineCount++
    if (state === 'in-game') inGameCount++
  }

  return { onlineCount, inGameCount, hotCount: hotInstancesCount }
}

// ─── Hot instances ────────────────────────────────────────────────────────────

/** One hot instance: friends in the very same instance, and what is known about it. */
export interface HotInstance {
  /** The platform and the shared key of the instance: the React key, and the last tiebreak. */
  groupKey: string
  platform: Platform
  /** What the friends' records say about it together. */
  instance: InstanceInfo
  /** Which moderation context applies; unknown when the records disagree. */
  policySpace: PolicySpace
  /** By name. The cards name the first few, and Join goes through the first one it can. */
  members: Friend[]
}

/**
 * One instance from every friend's record of it. The records can disagree for a
 * moment: a name, a picture or a count that one still misses comes from another,
 * and an access that one could not read makes the answer unknown (VRX-244).
 */
function mergedInstance(records: InstanceInfo[]): InstanceInfo {
  const known = <Field extends keyof InstanceInfo>(field: Field): InstanceInfo[Field] =>
    (records.find((record) => record[field] !== null) ?? records[0]!)[field]
  return {
    ...records[0]!,
    worldName: known('worldName'),
    thumbnailUrl: known('thumbnailUrl'),
    groupName: known('groupName'),
    groupId: known('groupId'),
    groupImageUrl: known('groupImageUrl'),
    region: known('region'),
    userCount: known('userCount'),
    opennessUnknown: records.some((record) => record.opennessUnknown === true)
  }
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The instances with at least `threshold` friends in them, the fullest first.
 *
 * A hot instance is several friends in the SAME instance (owner, 2026-08-01,
 * VRX-237): never the same world, never the same access. Who counts and which
 * instance they are in are the two shared rules in `@shared/hotInstanceKey`,
 * which the main process uses for its alert too, so a toast and the cards never
 * disagree. Friends who hide where they are (Ask Me, Do Not Disturb) do not
 * count and are never named.
 */
export function getHotInstances(friends: readonly Friend[], threshold: number): HotInstance[] {
  const groups = new Map<string, { friend: Friend; instance: InstanceInfo }[]>()
  for (const friend of friends) {
    const { platform, instance } = friend
    if (instance === null || !isHotInstanceMember(friend)) continue
    const groupKey = `${platform} ${hotInstanceKey(platform, instance.instanceId, instance.worldId)}`
    const group = groups.get(groupKey)
    if (group === undefined) groups.set(groupKey, [{ friend, instance }])
    else group.push({ friend, instance })
  }
  return [...groups]
    .filter(([, group]) => group.length >= threshold)
    .map(([groupKey, group]): HotInstance => {
      const { platform } = group[0]!.friend
      const spaces = new Set(group.map(({ instance }) => policySpaceFor(platform, instance)))
      return {
        groupKey,
        platform,
        instance: mergedInstance(group.map(({ instance }) => instance)),
        policySpace: spaces.size === 1 ? [...spaces][0]! : 'unknown',
        members: group
          .map(({ friend }) => friend)
          .sort((a, b) => a.displayName.localeCompare(b.displayName))
      }
    })
    .sort(
      (a, b) =>
        b.members.length - a.members.length ||
        // A world without a name yet goes last.
        byText(a.instance.worldName ?? '\uffff', b.instance.worldName ?? '\uffff') ||
        byText(a.groupKey, b.groupKey)
    )
}

/**
 * Cap for a compact dashboard section, and for a section that shares its row.
 * A full-width picture section is not capped here (`dashboardSectionCards`).
 */
export const DASHBOARD_SECTION_CARDS = 2

/**
 * The Dashboard's platform-fair pick (owner, 2026-10-18). From a list already
 * sorted best-first, take each platform's top item first, then fill any
 * remaining slots by overall order. With only one platform present, or room
 * for one item, this is simply the top `count`. The result keeps the input
 * order, so the larger one still comes first.
 */
export function pickOnePerPlatform<T extends { platform: Platform }>(
  sorted: readonly T[],
  count: number = DASHBOARD_SECTION_CARDS
): T[] {
  const platforms = new Set<Platform>()
  const picked = new Set<T>()
  for (const item of sorted) {
    if (picked.size >= count) break
    if (platforms.has(item.platform)) continue
    platforms.add(item.platform)
    picked.add(item)
  }
  for (const item of sorted) {
    if (picked.size >= count) break
    picked.add(item)
  }
  return sorted.filter((item) => picked.has(item))
}

/** The small Dashboard sections that each take a cell of their own. */
export type GlanceSection = Extract<DashboardSection, 'wearing-now' | 'invites'>
