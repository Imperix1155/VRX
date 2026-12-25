import type { ActivityEntry } from '@shared/activity'
import type { FriendSort, OpennessTier } from '@shared/types'
import { isFriendJoinable } from '@shared/joinability'
import { hotInstanceKey } from '@shared/hotInstanceKey'
import { compareNames } from './compareNames'
import { friendKey } from './friendKey'
import { sectionRank, type LinkedRow } from './projectLinkedFriends'
import { isWorldHidden } from './statusRing'

/**
 * Friends list order inside each group (owner, 2026-11-02). Every choice keeps
 * the groups (In-Game, Online, Offline) and falls back to the name, so a row
 * never jumps between groups and two friends with the same key keep a fixed
 * order. Nothing here reads a platform: Recent uses the Activity list VRX
 * already keeps, World and Joinable use the presence each row already has.
 */

/** Most open first; matches the instance pill ladder (DESIGN.md §6). */
const OPENNESS_RANK: Record<OpennessTier, number> = {
  public: 0,
  'friends-plus': 1,
  friends: 2,
  'invite-plus': 3,
  invite: 4,
  offline: 5
}

/** Newest Activity time per friend. The list is newest first. */
export function latestActivityByFriend(
  entries: readonly ActivityEntry[] | undefined
): Map<string, number> {
  const latest = new Map<string, number>()
  for (const entry of entries ?? []) {
    const key = friendKey(entry)
    const current = latest.get(key)
    if (current === undefined || entry.at > current) latest.set(key, entry.at)
  }
  return latest
}

interface ShownInstance {
  /** The shared instance identity (`hotInstanceKey`), namespaced by platform. */
  key: string
  worldName: string
}

/** The shown instance a row is in, or null when it is in none we can see. */
function visibleInstance(row: LinkedRow): ShownInstance | null {
  for (const account of row.accounts) {
    if (account.presence.state !== 'in-game' || isWorldHidden(account)) continue
    const instance = account.instance
    if (instance === null) continue
    const key = `${account.platform}\u0000${hotInstanceKey(account.platform, instance)}`
    return { key, worldName: instance.worldName ?? '' }
  }
  return null
}

/** How open the most open place is that VRX can join, or Infinity for none. */
function joinRank({ accounts }: LinkedRow): number {
  return Math.min(
    ...accounts.filter(isFriendJoinable).map(({ instance }) => OPENNESS_RANK[instance.openness])
  )
}

function recentAt({ accounts }: LinkedRow, latest: ReadonlyMap<string, number>): number {
  return Math.max(...accounts.map((account) => latest.get(friendKey(account)) ?? -Infinity))
}

/** Highest first. Two infinite keys are alike: subtracting them would not say so. */
function descending(left: number, right: number): number {
  return left === right ? 0 : right > left ? 1 : -1
}

export interface FriendSortContext {
  /** From {@link latestActivityByFriend}; only Recent reads it. */
  latestActivity: ReadonlyMap<string, number>
}

/**
 * The rows in the chosen order, grouped as before. Input rows come from
 * `projectLinkedFriends` (group, then name); Name returns them unchanged.
 */
export function sortFriendRows(
  rows: readonly LinkedRow[],
  sort: FriendSort,
  context: FriendSortContext
): LinkedRow[] {
  if (sort === 'name') return rows as LinkedRow[]
  // World: friends in the same instance sit together, the biggest crowd first.
  const crowd = new Map<string, number>()
  if (sort === 'world') {
    for (const row of rows) {
      const instance = visibleInstance(row)
      if (instance === null) continue
      crowd.set(instance.key, (crowd.get(instance.key) ?? 0) + 1)
    }
  }
  const compareKey = (left: LinkedRow, right: LinkedRow): number => {
    if (sort === 'recent') {
      return descending(
        recentAt(left, context.latestActivity),
        recentAt(right, context.latestActivity)
      )
    }
    if (sort === 'joinable') return descending(joinRank(right), joinRank(left))
    const leftInstance = visibleInstance(left)
    const rightInstance = visibleInstance(right)
    if (leftInstance === null || rightInstance === null) {
      return (leftInstance === null ? 1 : 0) - (rightInstance === null ? 1 : 0)
    }
    const leftKey = leftInstance.key
    const rightKey = rightInstance.key
    if (leftKey === rightKey) return 0
    const bySize = (crowd.get(rightKey) ?? 0) - (crowd.get(leftKey) ?? 0)
    if (bySize !== 0) return bySize
    const byWorld = compareNames(leftInstance.worldName, rightInstance.worldName)
    return byWorld !== 0 ? byWorld : leftKey < rightKey ? -1 : 1
  }
  // Friends who are alike stay in name order: the sort is stable.
  return [...rows].sort(
    (left, right) =>
      sectionRank(left.section) - sectionRank(right.section) || compareKey(left, right)
  )
}
