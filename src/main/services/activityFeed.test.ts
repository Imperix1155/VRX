import { describe, expect, it, vi } from 'vitest'
import type { ActivityEntry, ActivityKind, ActivityListRequest } from '@shared/activity'
import type { BroadcastAdapterEvent } from '@shared/ipc'
import type { InstanceInfo, Platform } from '@shared/types'
import { instanceInfo, vrcFriend } from '@shared/__testutils__/friends'
import { savedHistory, type SavedHistory } from './__testutils__/savedHistory'
import { ActivityFeed } from './activityFeed'
import { friendNews } from './__testutils__/friendNews'
import { NO_NEWS, type FriendMove, type Place } from './friendMoves'

/** An event that names no world. */
const QUIET: BroadcastAdapterEvent = { type: 'roster-changed', platform: 'vrchat' }

const at = (worldName: string | null, room = '1'): Place => ({
  worldId: `wrld_${room}`,
  instanceId: room,
  worldName
})

/** Friends do this, one after another. Alice, on VRChat, unless a test says otherwise. */
function happens(feed: ActivityFeed, ...moves: Partial<FriendMove>[]): void {
  const alice = { platform: 'vrchat', platformUserId: 'usr_a', displayName: 'Alice' } as const
  for (const move of moves) {
    feed.consume(QUIET, {
      moves: [{ ...alice, kinds: ['online'], place: null, ...move }],
      hot: []
    })
  }
}
const kai = { platform: 'chilloutvr', platformUserId: 'cvr-1', displayName: 'Kai' } as const

/** VRChat says what a world is called. */
function named(feed: ActivityFeed, worldId: string, worldName: string): void {
  const event = { type: 'world-metadata', platform: 'vrchat', worldId, worldName } as const
  feed.consume({ ...event, thumbnailUrl: null }, NO_NEWS)
}

const cvrSnapshot = (instance: InstanceInfo): BroadcastAdapterEvent => ({
  type: 'presence-snapshot',
  platform: 'chilloutvr',
  entries: [{ platformUserId: 'cvr-1', presence: { state: 'in-game' }, instance }]
})

function setup(enabled = true): {
  feed: ActivityFeed
  saved: SavedHistory
  /** A feed over the same file, as a restart would build. */
  restart: () => ActivityFeed
  onChanged: ReturnType<typeof vi.fn>
  advance: (ms: number) => void
  setEnabled: (value: boolean) => void
} {
  let wall = 1_000_000
  let isOn = enabled
  const saved = savedHistory()
  const onChanged = vi.fn()
  const start = (): ActivityFeed =>
    new ActivityFeed({
      saved,
      now: () => wall,
      isEnabled: () => isOn,
      onChanged
    })
  return {
    feed: start(),
    saved,
    restart: start,
    onChanged,
    advance: (ms) => {
      wall += ms
    },
    setEnabled: (value) => {
      isOn = value
    }
  }
}

/** These friends come online, one entry each. */
function bringOnline(feed: ActivityFeed, ...ids: string[]): void {
  happens(feed, ...ids.map((platformUserId) => ({ platformUserId })))
}

/** What a page shows: both platforms, every kind, the newest 300. */
function listed(feed: ActivityFeed, request: Partial<ActivityListRequest> = {}): ActivityEntry[] {
  return feed.list({
    platforms: ['vrchat', 'chilloutvr'],
    filter: 'all',
    count: 300,
    ...request
  }).rows
}

const people = (feed: ActivityFeed): string[] => listed(feed).map((entry) => entry.platformUserId)

/** The kinds in the file, newest first. */
const savedKinds = ({ database }: SavedHistory): ActivityKind[] =>
  database
    .newestActivity({
      accounts: [{ accountKey: 'vrchat:usr_me', friends: null }],
      kinds: null,
      limit: 10
    })
    .map((row) => row.kind)

describe('ActivityFeed', () => {
  it('records coming online into a world as one entry, then moves and going offline', () => {
    const { feed, advance } = setup()
    happens(feed, { kinds: ['online', 'in-game'], place: at('Pug Lounge') })
    advance(1000)
    happens(feed, { kinds: ['in-game'], place: at('Night Market', '2') })
    advance(1000)
    happens(feed, { kinds: ['offline'] })

    expect(
      listed(feed).map(({ kind, worldName, displayName }) => [kind, worldName, displayName])
    ).toEqual([
      ['offline', null, 'Alice'],
      ['world', 'Night Market', 'Alice'],
      ['online', 'Pug Lounge', 'Alice']
    ])
    const [offline, world, online] = listed(feed) as [ActivityEntry, ActivityEntry, ActivityEntry]
    expect(online.at).toBe(1_000_000)
    expect(world.at).toBe(1_001_000)
    expect(offline.at).toBe(1_002_000)
    expect(offline.id).toBeGreaterThan(world.id)
    // The place itself never crosses IPC.
    expect(Object.keys(online).sort()).toEqual(
      ['at', 'displayName', 'id', 'kind', 'platform', 'platformUserId', 'worldName'].sort()
    )
  })

  it('never records a world or a move of a friend who hides where they are', () => {
    const { feed, saved } = setup()
    const newsOf = friendNews()
    newsOf({ type: 'friend-added', platform: 'vrchat', friend: vrcFriend() })
    for (const [status, room] of [
      ['ask-me', '1'],
      ['dnd', '2']
    ] as const) {
      const friend = vrcFriend({
        status,
        presence: { state: 'in-game' },
        instance: instanceInfo({ worldId: `wrld_${room}`, instanceId: room })
      })
      const event = { type: 'friend-presence', platform: 'vrchat', friend } as const
      feed.consume(event, newsOf(event))
    }
    named(feed, 'wrld_1', 'Secret Room')

    expect(listed(feed).map(({ kind, worldName }) => [kind, worldName])).toEqual([['online', null]])
    expect(savedKinds(saved)).toEqual(['online'])
  })

  it('fills in a VRChat world name that arrives shortly after, but not much later', () => {
    const { feed, advance, onChanged } = setup()
    happens(feed, { kinds: ['online', 'in-game'], place: at(null) })
    onChanged.mockClear()

    named(feed, 'wrld_1', 'Pug Lounge')
    expect(listed(feed)[0]?.worldName).toBe('Pug Lounge')
    expect(onChanged).toHaveBeenCalledTimes(1)

    happens(feed, { displayName: 'Bob', kinds: ['in-game'], place: at(null, '9') })
    advance(11 * 60_000)
    named(feed, 'wrld_9', 'Too Late')
    expect(listed(feed)[0]).toMatchObject({ displayName: 'Bob', worldName: null })
  })

  it('fills in a ChilloutVR world once an instance says which it is', () => {
    const { feed } = setup()
    happens(feed, { ...kai, kinds: ['online', 'in-game'], place: { ...at(null), worldId: '1' } })
    // Until then its name is the label of the instance, never shown as a world.
    const label = instanceInfo({ worldId: '1', instanceId: '1', worldName: 'Room (#42)' })
    feed.consume(cvrSnapshot(label), NO_NEWS)
    expect(listed(feed)).toMatchObject([{ kind: 'online', displayName: 'Kai', worldName: null }])

    const known = instanceInfo({ worldId: 'w-1', instanceId: '1', worldName: 'Sunset Bay' })
    feed.consume(cvrSnapshot(known), NO_NEWS)
    expect(listed(feed)).toMatchObject([{ kind: 'online', worldName: 'Sunset Bay' }])
  })

  it('records nothing while turned off, and picks up cleanly when turned back on', () => {
    const { feed, onChanged, setEnabled } = setup(false)
    happens(feed, { kinds: ['online'] })
    expect(listed(feed)).toEqual([])
    expect(onChanged).not.toHaveBeenCalled()

    setEnabled(true)
    happens(feed, { kinds: ['offline'] })
    expect(listed(feed).map((entry) => entry.kind)).toEqual(['offline'])
  })

  it('clears only the platforms and the kind the page shows', () => {
    const { feed } = setup()
    happens(feed, { kinds: ['online'] }, { kinds: ['offline'] }, kai)
    const kinds = (): string[] => listed(feed).map((entry) => `${entry.platform}:${entry.kind}`)
    expect(kinds()).toEqual(['chilloutvr:online', 'vrchat:offline', 'vrchat:online'])

    // VRChat in view, Show set to Online: ChilloutVR and VRChat's offline stay.
    feed.clear(['vrchat'], 'online')
    expect(kinds()).toEqual(['chilloutvr:online', 'vrchat:offline'])
    // Nothing in view matches: nothing changes.
    feed.clear(['vrchat'], 'world')
    expect(kinds()).toEqual(['chilloutvr:online', 'vrchat:offline'])

    feed.clear(['vrchat'], 'all')
    expect(kinds()).toEqual(['chilloutvr:online'])
    feed.clear(['vrchat', 'chilloutvr'], 'all')
    expect(listed(feed)).toEqual([])
  })

  it('does not announce changes for events that record nothing', () => {
    const { feed, onChanged } = setup()
    feed.consume(QUIET, NO_NEWS)
    named(feed, 'wrld_1', 'Pug Lounge')
    expect(onChanged).not.toHaveBeenCalled()
  })
})

describe('ActivityFeed and the file', () => {
  it("shows an account's entries again after a restart, with ids that keep increasing", () => {
    const { feed, restart } = setup()
    bringOnline(feed, 'usr_a', 'usr_b')
    const before = listed(feed)
    expect(before).toHaveLength(2)

    const second = restart()
    expect(listed(second)).toEqual(before)
    bringOnline(second, 'usr_c')
    expect(people(second)).toEqual(['usr_c', 'usr_b', 'usr_a'])
    expect(listed(second)[0]!.id).toBeGreaterThan(before[0]!.id)
  })

  it('shows what a restore brought, never giving an id again', () => {
    const { feed, saved } = setup()
    saved.isSaving = false
    bringOnline(feed, 'usr_a')
    const before = listed(feed)[0]!.id

    // A restored backup: other rows, one with a higher id than any given out.
    saved.database.insertActivity({
      id: before + 40,
      accountKey: 'vrchat:usr_me',
      kind: 'offline',
      platformUserId: 'usr_r',
      displayName: 'Restored',
      worldName: null,
      previousName: null,
      at: 5
    })
    feed.restored()
    expect(people(feed)).toEqual(['usr_r'])

    bringOnline(feed, 'usr_c')
    expect(listed(feed)[0]?.id).toBe(before + 41)
  })

  it('names no restored entry after a world that belonged to another one', () => {
    const { feed, saved } = setup()
    happens(feed, { kinds: ['in-game'], place: at(null) })
    const { id } = listed(feed)[0]!

    // The backup came from another computer, where this id was someone else's.
    saved.database.deleteEverything(0)
    saved.database.insertActivity({
      id,
      accountKey: 'vrchat:usr_me',
      kind: 'world',
      platformUserId: 'usr_r',
      displayName: 'Restored',
      worldName: null,
      previousName: null,
      at: 5
    })
    feed.restored()
    named(feed, 'wrld_1', 'Pug Lounge')
    expect(listed(feed)).toMatchObject([{ id, displayName: 'Restored', worldName: null }])
  })

  it.each([
    ['saved', true],
    ['not saved', false]
  ])('shows each account only its own entries, %s, and nothing while signed out', (_, isSaving) => {
    const { feed, saved, onChanged } = setup()
    saved.isSaving = isSaving
    bringOnline(feed, 'usr_a')

    saved.accounts.vrchat = 'vrchat:usr_other'
    expect(people(feed)).toEqual([])
    bringOnline(feed, 'usr_z')
    expect(people(feed)).toEqual(['usr_z'])

    delete saved.accounts.vrchat
    onChanged.mockClear()
    bringOnline(feed, 'usr_nobody')
    expect(people(feed)).toEqual([])
    expect(onChanged).not.toHaveBeenCalled()

    saved.accounts.vrchat = 'vrchat:usr_me'
    expect(people(feed)).toEqual(['usr_a'])
  })

  it.each([
    ['saved', true],
    ['not saved', false]
  ])('gives the newest entries, %s, as far back as asked', (_, isSaving) => {
    const { feed, saved } = setup()
    saved.isSaving = isSaving
    bringOnline(feed, 'usr_a', 'usr_b', 'usr_c')
    const read = (count: number): [string[], boolean] => {
      const { rows, hasMore } = feed.list({ platforms: ['vrchat'], filter: 'all', count })
      return [rows.map((entry) => entry.platformUserId), hasMore]
    }
    expect(read(2)).toEqual([['usr_c', 'usr_b'], true])
    expect(read(3)).toEqual([['usr_c', 'usr_b', 'usr_a'], false])
  })

  it.each([
    ['saved', true],
    ['not saved', false]
  ])("reads a friend, %s, only under their own platform's account", (_, isSaving) => {
    const { feed, saved } = setup()
    saved.isSaving = isSaving
    bringOnline(feed, 'same-id', 'usr_b')
    happens(feed, { ...kai, platformUserId: 'same-id' })
    const platforms = (on: Platform[], request: Partial<ActivityListRequest> = {}): Platform[] =>
      listed(feed, {
        friends: on.map((platform) => ({ platform, friendId: 'same-id' })),
        ...request
      }).map((entry) => entry.platform)
    expect(platforms(['vrchat'])).toEqual(['vrchat'])
    expect(platforms(['vrchat', 'chilloutvr'])).toEqual(['chilloutvr', 'vrchat'])
    // A friend on a platform that is not asked for is not read.
    expect(platforms(['chilloutvr'], { platforms: ['vrchat'] })).toEqual([])
  })

  it.each([
    ['saved', true],
    ['not saved', false]
  ])('finds entries, %s, by name, kind and inclusive dates', (_, isSaving) => {
    const { feed, saved, advance } = setup()
    saved.isSaving = isSaving
    happens(feed, {})
    advance(1_000)
    happens(feed, { platformUserId: 'usr_b', displayName: 'Bob' })
    advance(1_000)
    happens(feed, { kinds: ['offline'] })

    const found = (
      query: ActivityListRequest['query'],
      filter: ActivityListRequest['filter'] = 'all'
    ): string[] =>
      listed(feed, { filter, query }).map((entry) => `${entry.displayName}:${entry.kind}`)
    expect(found({ text: 'ali' })).toEqual(['Alice:offline', 'Alice:online'])
    expect(found({ text: 'ali' }, 'offline')).toEqual(['Alice:offline'])
    expect(found({ from: 1_000_000, to: 1_000_000 })).toEqual(['Alice:online'])
    expect(found({ from: 1_002_000, to: 1_002_000 })).toEqual(['Alice:offline'])
    expect(found({ from: 1_000_001, to: 1_000_999 })).toEqual([])
    expect(savedKinds(saved)).toHaveLength(isSaving ? 3 : 0)
  })

  it('saves what it held once saving is on, and a name that arrives after that', () => {
    const { feed, saved } = setup()
    saved.isSaving = false
    bringOnline(feed, 'usr_a')
    happens(feed, { kinds: ['in-game'], place: at(null) })
    const before = listed(feed)
    expect(before.map((entry) => entry.kind)).toEqual(['world', 'online'])
    expect(savedKinds(saved)).toEqual([])

    saved.isSaving = true
    feed.save()
    feed.save()
    expect(savedKinds(saved)).toEqual(['world', 'online'])
    expect(listed(feed)).toEqual(before)

    named(feed, 'wrld_1', 'Pug Lounge')
    expect(listed(feed)[0]?.worldName).toBe('Pug Lounge')
  })

  it('holds an entry the file could not take, and saves it with the next tidy-up', () => {
    const { feed, saved } = setup()
    vi.spyOn(saved.database, 'insertActivity').mockReturnValueOnce(false)
    bringOnline(feed, 'usr_a', 'usr_b')
    expect(people(feed)).toEqual(['usr_b', 'usr_a'])
    expect(savedKinds(saved)).toHaveLength(1)

    feed.save()
    expect(people(feed)).toEqual(['usr_b', 'usr_a'])
    expect(savedKinds(saved)).toHaveLength(2)
  })

  it('forgets what it holds, and nothing in the file', () => {
    const { feed, saved } = setup()
    bringOnline(feed, 'usr_a')
    saved.isSaving = false
    bringOnline(feed, 'usr_b')
    feed.forget()
    expect(people(feed)).toEqual(['usr_a'])
  })
})
