import type { LinkedProfile } from '@shared/linkedProfiles'
import {
  FRIEND_SECTIONS,
  PLATFORMS,
  type Friend,
  type FriendSection,
  type Platform
} from '@shared/types'
import { compareNames } from './compareNames'
import { friendKey, type FriendAccount } from './friendKey'
import { matches } from './splitByMatch'

/** Whose details to show: a friend, and with them the person they are linked to. */
export type ProfileTarget = FriendAccount & {
  /** Only this account, also when it is part of a linked person. */
  alone: boolean
}

export function targetOf(
  { platform, platformUserId }: FriendAccount,
  alone: boolean
): ProfileTarget {
  return { platform, platformUserId, alone }
}

/** A friend or a linked person, as the friends lists have them now. */
export interface ResolvedProfile {
  /** The linked person, also while only one of their accounts is shown. */
  person: LinkedProfile | null
  /** Whether this is that person as a whole. */
  combined: boolean
  /** The listed accounts it shows, VRChat's first. */
  accounts: Friend[]
  /** The one among them that gives picture and status. */
  header: Friend
  name: string
}

export interface LinkedRow extends ResolvedProfile {
  key: string
  /** The same for every row of one person. */
  personKey: string
  /** While searching: the person's other name that matched when `name` does
   *  not, so the row can show why it is listed. */
  matchedName?: string
  section: FriendSection
  platformMark: Platform | 'vrx'
}

export interface ProjectionInput {
  /** Both platforms' friends, VRChat's first. */
  friends: readonly Friend[]
  people: readonly LinkedProfile[]
  filter: 'all' | Platform
  /** Trimmed; empty lists everyone. */
  search: string
}

const SECTION_BY_STATE = {
  'in-game': 'in-game',
  active: 'online',
  offline: 'offline'
} as const satisfies Record<Friend['presence']['state'], FriendSection>

function sectionOf(friend: Friend): FriendSection {
  return SECTION_BY_STATE[friend.presence.state]
}

/** A group's place in the list: the most present first. */
export function sectionRank(section: FriendSection): number {
  return FRIEND_SECTIONS.indexOf(section)
}

/** The most present account, or the preferred one of two that are alike. */
function headerOf(accounts: readonly Friend[], person: LinkedProfile | null): Friend {
  return accounts.reduce((best, account) => {
    const order = sectionRank(sectionOf(account)) - sectionRank(sectionOf(best))
    const isPreferred = account.platform === person?.preferredPlatform
    return order < 0 || (order === 0 && isPreferred) ? account : best
  })
}

/** What VRX calls a linked person. */
export function nameFor(
  { customName, preferredPlatform, defaultName }: LinkedProfile,
  accounts: readonly Friend[]
): string {
  const preferred = accounts.find(({ platform }) => platform === preferredPlatform)
  return customName ?? preferred?.displayName ?? defaultName
}

/** Everything a search finds a linked person by, the accounts' own names first. */
function namesOf({ customName, defaultName }: LinkedProfile, accounts: Friend[]): string[] {
  return [...accounts.map(({ displayName }) => displayName), customName ?? '', defaultName]
}

/** What a target shows now, or null when that friend is not listed. */
export function resolveLinkedProfile(
  target: ProfileTarget | null,
  friends: readonly Friend[],
  people: readonly LinkedProfile[]
): ResolvedProfile | null {
  if (target === null) return null
  const person =
    people.find(({ friendIds }) => friendIds[target.platform] === target.platformUserId) ?? null
  const combined = person !== null && !target.alone
  const accounts = friends.filter((friend) =>
    combined
      ? person.friendIds[friend.platform] === friend.platformUserId
      : friendKey(friend) === friendKey(target)
  )
  if (accounts.length === 0) return null
  const header = headerOf(accounts, person)
  const name = combined ? nameFor(person, accounts) : header.displayName
  return { person, combined, accounts, header, name }
}

/** The row of a linked person with these accounts, or of one of them `alone`. */
export function personRow(
  person: LinkedProfile,
  accounts: Friend[],
  search: string,
  alone?: Friend
): LinkedRow {
  const personKey = `person:${person.id}`
  const shown = alone ? [alone] : accounts
  const header = headerOf(shown, person)
  const name = alone ? alone.displayName : nameFor(person, accounts)
  const present = shown.filter(({ presence }) => presence.state !== 'offline')
  const [only, other] = present.length > 0 ? present : shown
  return {
    key: alone ? `${personKey}:${friendKey(alone)}` : personKey,
    personKey,
    person,
    combined: !alone,
    accounts: shown,
    header,
    name,
    matchedName: matches(name, search)
      ? undefined
      : namesOf(person, accounts).find((other) => matches(other, search)),
    section: sectionOf(header),
    platformMark: only && !other ? only.platform : 'vrx'
  }
}

// A friend who changes becomes a new object. So a live update for one friend
// leaves every other row, and what is drawn from it, as it was.
const friendRows = new WeakMap<Friend, LinkedRow>()

function friendRow(friend: Friend): LinkedRow {
  let row = friendRows.get(friend)
  if (row === undefined) {
    const key = friendKey(friend)
    row = {
      key,
      personKey: key,
      person: null,
      combined: false,
      accounts: [friend],
      header: friend,
      name: friend.displayName,
      section: sectionOf(friend),
      platformMark: friend.platform
    }
    friendRows.set(friend, row)
  }
  return row
}

function buildRows({ friends, people, filter, search }: ProjectionInput): LinkedRow[] {
  const personOf = new Map<string, LinkedProfile>()
  for (const person of people) {
    for (const platform of PLATFORMS) {
      const platformUserId = person.friendIds[platform]
      if (platformUserId !== null) personOf.set(friendKey({ platform, platformUserId }), person)
    }
  }
  const isShown = ({ platform }: Friend): boolean => filter === 'all' || platform === filter
  const rows: LinkedRow[] = []
  const linked = new Map<LinkedProfile, Friend[]>()
  for (const friend of friends) {
    const person = personOf.get(friendKey(friend))
    if (person) linked.set(person, [...(linked.get(person) ?? []), friend])
    else if (isShown(friend) && matches(friend.displayName, search)) rows.push(friendRow(friend))
  }
  for (const [person, accounts] of linked) {
    if (!namesOf(person, accounts).some((name) => matches(name, search))) continue
    const states = accounts.map(({ presence }) => presence.state)
    // In game on one platform and only online on the other: a row in each group.
    if (filter === 'all' && !(states.includes('in-game') && states.includes('active')))
      rows.push(personRow(person, accounts, search))
    else
      for (const account of accounts.filter(isShown))
        rows.push(personRow(person, accounts, search, account))
  }
  return rows
}

/** The friends list by group and name, with a linked person's accounts together. */
export function projectLinkedFriends(input: ProjectionInput): LinkedRow[] {
  return buildRows(input).sort(
    (left, right) =>
      sectionRank(left.section) - sectionRank(right.section) ||
      compareNames(left.name, right.name) ||
      (left.key < right.key ? -1 : 1)
  )
}

/** How many people in that list are online or in game. */
export function countOnlinePeople(input: ProjectionInput): number {
  const online = buildRows(input).filter(({ section }) => section !== 'offline')
  return new Set(online.map(({ personKey }) => personKey)).size
}
