import { describe, expect, it, vi } from 'vitest'
import type {
  AdapterEvent,
  CvrFriend,
  Friend,
  InstanceInfo,
  Platform,
  VrcFriend
} from '@shared/types'
import type {
  ActivityEntry,
  ActivityFilter,
  ActivityKind,
  ActivityPageCursor
} from '@shared/activity'
import { ACTIVITY_MAX_ENTRIES_PER_PLATFORM, ACTIVITY_PAGE_SIZE } from '@shared/constants'
import { savedHistory, type SavedHistory } from './__testutils__/savedHistory'
import { ActivityFeed } from './activityFeed'

function instance(
  worldId: string,
  instanceId: string,
  worldName: string | null = 'The Great Pug'
): InstanceInfo {
  return {
    worldId,
    instanceId,
    worldName,
    thumbnailUrl: null,
    type: 'public',
    openness: 'public',
    isGroup: false,
    groupName: null,
    groupId: null,
    groupImageUrl: null,
    region: null,
    userCount: null
  }
}

function vrcFriend(
  state: Friend['presence']['state'],
  currentInstance: InstanceInfo | null = null,
  platformUserId = 'usr_a',
  status: VrcFriend['status'] = 'online',
  displayName = 'Alice'
): VrcFriend {
  return {
    platformUserId,
    platform: 'vrchat',
    displayName,
    avatarUrl: null,
    presence: { state },
    instance: currentInstance,
    status,
    statusDescription: null,
    trustRank: null
  }
}

function cvrFriend(platformUserId: string, displayName: string): CvrFriend {
  return {
    platformUserId,
    platform: 'chilloutvr',
    displayName,
    avatarUrl: null,
    presence: { state: 'offline' },
    instance: null,
    status: null,
    statusDescription: null,
    trustRank: null
  }
}

function presence(friend: Friend): AdapterEvent {
  return { type: 'friend-presence', platform: friend.platform, friend }
}

function cvrSnapshot(
  entries: Array<{ platformUserId: string; instance: InstanceInfo | null }>
): AdapterEvent {
  return {
    type: 'presence-snapshot',
    platform: 'chilloutvr',
    entries: entries.map((entry) => ({ ...entry, presence: { state: 'in-game' as const } }))
  }
}

function setup(enabled = true): {
  feed: ActivityFeed
  saved: SavedHistory
  /** A feed over the same saved copy, as a restart would build. */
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
      clock: () => wall,
      isEnabled: () => isOn,
      resolveName: () => null,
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

/** Friends the feed learns silently, who then come online: one entry each. */
function bringOnline(feed: ActivityFeed, ...ids: string[]): void {
  feed.seedRoster(
    'vrchat',
    ids.map((id) => vrcFriend('offline', null, id))
  )
  for (const id of ids) feed.consume(presence(vrcFriend('active', null, id)))
}

function goOffline(feed: ActivityFeed, platformUserId: string): void {
  feed.consume({ type: 'friend-offline', platform: 'vrchat', platformUserId })
}

const people = (entries: readonly ActivityEntry[]): string[] =>
  entries.map((entry) => entry.platformUserId)

const savedKinds = (saved: SavedHistory): ActivityKind[] =>
  saved.database.recentActivity('vrchat:usr_me', 10).map((row) => row.kind)

describe('ActivityFeed', () => {
  it('records online into a world as one entry, then moves and going offline', () => {
    const { feed, advance } = setup()
    feed.seedRoster('vrchat', [vrcFriend('offline')])

    feed.consume(presence(vrcFriend('in-game', instance('wrld_1', '100', 'Pug Lounge'))))
    advance(1000)
    feed.consume(presence(vrcFriend('in-game', instance('wrld_2', '200', 'Night Market'))))
    advance(1000)
    feed.consume({ type: 'friend-offline', platform: 'vrchat', platformUserId: 'usr_a' })

    expect(
      feed.list().map(({ kind, worldName, displayName }) => [kind, worldName, displayName])
    ).toEqual([
      ['offline', null, 'Alice'],
      ['world', 'Night Market', 'Alice'],
      ['online', 'Pug Lounge', 'Alice']
    ])
    const [offline, world, online] = feed.list() as [ActivityEntry, ActivityEntry, ActivityEntry]
    expect(online.at).toBe(1_000_000)
    expect(world.at).toBe(1_001_000)
    expect(offline.at).toBe(1_002_000)
    expect(offline.id).toBeGreaterThan(world.id)
    // Main-only backfill keys never cross IPC.
    expect(Object.keys(online).sort()).toEqual(
      ['at', 'displayName', 'id', 'kind', 'platform', 'platformUserId', 'worldName'].sort()
    )
  })

  it('never records a world or a move for Ask Me and Do Not Disturb friends', () => {
    const { feed } = setup()
    feed.seedRoster('vrchat', [vrcFriend('offline', null, 'usr_a', 'ask-me')])

    feed.consume(presence(vrcFriend('in-game', instance('wrld_1', '100'), 'usr_a', 'ask-me')))
    feed.consume(presence(vrcFriend('in-game', instance('wrld_2', '200'), 'usr_a', 'dnd')))
    feed.consume({
      type: 'world-metadata',
      platform: 'vrchat',
      worldId: 'wrld_1',
      worldName: 'Secret Room',
      thumbnailUrl: null
    })

    expect(feed.list().map(({ kind, worldName }) => [kind, worldName])).toEqual([['online', null]])
  })

  it('fills a VRChat world name that resolves shortly after, but not much later', () => {
    const { feed, advance, onChanged } = setup()
    feed.seedRoster('vrchat', [
      vrcFriend('offline', null, 'usr_a'),
      vrcFriend('offline', null, 'usr_b', 'online', 'Bob')
    ])
    feed.consume(presence(vrcFriend('in-game', instance('wrld_1', '100', null), 'usr_a')))
    onChanged.mockClear()

    feed.consume({
      type: 'world-metadata',
      platform: 'vrchat',
      worldId: 'wrld_1',
      worldName: 'Pug Lounge',
      thumbnailUrl: null
    })
    expect(feed.list()[0]?.worldName).toBe('Pug Lounge')
    expect(onChanged).toHaveBeenCalledTimes(1)

    feed.consume(
      presence(vrcFriend('in-game', instance('wrld_9', '900', null), 'usr_b', 'online', 'Bob'))
    )
    advance(11 * 60_000)
    feed.consume({
      type: 'world-metadata',
      platform: 'vrchat',
      worldId: 'wrld_9',
      worldName: 'Too Late',
      thumbnailUrl: null
    })
    expect(feed.list()[0]).toMatchObject({ displayName: 'Bob', worldName: null })
  })

  it('records ChilloutVR the same way and fills its world once resolved', () => {
    const { feed } = setup()
    feed.seedRoster('chilloutvr', [cvrFriend('cvr-1', 'Kai')])
    // The first snapshot is the baseline.
    feed.consume(cvrSnapshot([]))

    // Unresolved: the world id repeats the instance id and the name is the
    // instance's own label, which is never shown as a world.
    feed.consume(
      cvrSnapshot([{ platformUserId: 'cvr-1', instance: instance('i-1', 'i-1', 'Room (#42)') }])
    )
    expect(feed.list()).toMatchObject([
      { kind: 'online', platform: 'chilloutvr', displayName: 'Kai', worldName: null }
    ])

    feed.consume(
      cvrSnapshot([{ platformUserId: 'cvr-1', instance: instance('w-1', 'i-1', 'Sunset Bay') }])
    )
    expect(feed.list()).toMatchObject([{ kind: 'online', worldName: 'Sunset Bay' }])

    feed.consume(cvrSnapshot([]))
    expect(feed.list().map((entry) => entry.kind)).toEqual(['offline', 'online'])
  })

  it('keeps every transition in a burst, unlike the rate-limited toasts', () => {
    const { feed } = setup()
    const ids = Array.from({ length: 10 }, (_, i) => `usr_${i}`)
    feed.seedRoster(
      'vrchat',
      ids.map((id) => vrcFriend('offline', null, id))
    )
    for (const id of ids) feed.consume(presence(vrcFriend('active', null, id)))
    expect(feed.list()).toHaveLength(10)
  })

  it('records nothing while turned off, and picks up cleanly when turned back on', () => {
    const { feed, onChanged, setEnabled } = setup(false)
    feed.seedRoster('vrchat', [vrcFriend('offline')])
    feed.consume(presence(vrcFriend('active')))
    expect(feed.list()).toEqual([])
    expect(onChanged).not.toHaveBeenCalled()

    setEnabled(true)
    feed.consume({ type: 'friend-offline', platform: 'vrchat', platformUserId: 'usr_a' })
    expect(feed.list().map((entry) => entry.kind)).toEqual(['offline'])
  })

  it('forgets a platform at an account boundary but keeps it for the same account', () => {
    const { feed } = setup()
    feed.seedRoster('vrchat', [vrcFriend('offline')])
    feed.seedRoster('chilloutvr', [cvrFriend('cvr-1', 'Kai')])
    feed.consume(presence(vrcFriend('active')))
    feed.consume(cvrSnapshot([]))
    feed.consume(cvrSnapshot([{ platformUserId: 'cvr-1', instance: null }]))
    expect(feed.list()).toHaveLength(2)

    feed.consume({ type: 'auth-invalidated', platform: 'vrchat' })
    expect(feed.list()).toHaveLength(2)

    feed.clearPlatform('vrchat')
    expect(feed.list().map((entry) => entry.platform)).toEqual(['chilloutvr'])
    feed.forget()
    expect(feed.list()).toEqual([])
  })

  it('clears only the platforms and the kind the page shows', () => {
    const { feed } = setup()
    feed.seedRoster('vrchat', [vrcFriend('offline')])
    feed.seedRoster('chilloutvr', [cvrFriend('cvr-1', 'Kai')])
    feed.consume(presence(vrcFriend('active')))
    feed.consume({ type: 'friend-offline', platform: 'vrchat', platformUserId: 'usr_a' })
    feed.consume(cvrSnapshot([]))
    feed.consume(cvrSnapshot([{ platformUserId: 'cvr-1', instance: null }]))
    const kinds = (): string[] => feed.list().map((entry) => `${entry.platform}:${entry.kind}`)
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
    expect(feed.list()).toEqual([])
  })

  it('caps each platform separately so one never pushes the other out', () => {
    const { feed } = setup()
    feed.seedRoster('chilloutvr', [cvrFriend('cvr-1', 'Kai')])
    feed.consume(cvrSnapshot([]))
    feed.consume(cvrSnapshot([{ platformUserId: 'cvr-1', instance: null }]))
    feed.seedRoster('vrchat', [vrcFriend('offline')])
    for (let i = 0; i < ACTIVITY_MAX_ENTRIES_PER_PLATFORM + 20; i++) {
      feed.consume(presence(vrcFriend('active')))
      feed.consume({ type: 'friend-offline', platform: 'vrchat', platformUserId: 'usr_a' })
    }
    const entries = feed.list()
    expect(entries.filter((entry) => entry.platform === 'vrchat')).toHaveLength(
      ACTIVITY_MAX_ENTRIES_PER_PLATFORM
    )
    expect(entries.filter((entry) => entry.platform === 'chilloutvr')).toHaveLength(1)
  })

  it('does not announce changes for events that record nothing', () => {
    const { feed, onChanged } = setup()
    feed.seedRoster('vrchat', [vrcFriend('active')])
    feed.consume(presence(vrcFriend('active')))
    feed.consume({ type: 'connection', platform: 'vrchat', health: 'live' })
    feed.consume({ type: 'roster-changed', platform: 'chilloutvr' })
    expect(onChanged).not.toHaveBeenCalled()
  })
})

describe('ActivityFeed and its saved copy', () => {
  const vrchat: ActivityPageCursor[] = [{ platform: 'vrchat', beforeId: null }]
  const both: ActivityPageCursor[] = [...vrchat, { platform: 'chilloutvr', beforeId: null }]

  it("brings an account's list back after a restart, with ids that keep increasing", () => {
    const { feed, restart } = setup()
    bringOnline(feed, 'usr_a', 'usr_b')
    const before = feed.list()
    expect(before).toHaveLength(2)

    const second = restart()
    expect(second.list()).toEqual([])
    second.hydrate('vrchat')
    expect(second.list()).toEqual(before)
    // Hydrating again adds nothing twice.
    second.hydrate('vrchat')
    expect(second.list()).toEqual(before)

    bringOnline(second, 'usr_c')
    const newest = second.list()[0]
    expect(newest?.platformUserId).toBe('usr_c')
    expect(newest?.id).toBeGreaterThan(Math.max(...before.map((entry) => entry.id)))
  })

  it('starts over from the saved copy after it was replaced, never reusing an id', () => {
    const { feed, saved } = setup()
    bringOnline(feed, 'usr_a')
    const before = feed.list()[0]!.id

    // A restored backup: other rows, one with a higher id than any given out.
    saved.database.deleteEverything(0)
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
    feed.reload()
    expect(people(feed.list())).toEqual(['usr_r'])

    bringOnline(feed, 'usr_c')
    expect(feed.list()[0]?.id).toBe(before + 41)
  })

  it('shows each account only what it saved, and nothing while signed out', () => {
    const { feed, saved } = setup()
    bringOnline(feed, 'usr_a')

    feed.clearPlatform('vrchat')
    expect(feed.list()).toEqual([])
    saved.accounts.vrchat = 'vrchat:usr_other'
    feed.hydrate('vrchat')
    expect(feed.list()).toEqual([])
    bringOnline(feed, 'usr_z')
    expect(people(feed.list())).toEqual(['usr_z'])

    feed.clearPlatform('vrchat')
    delete saved.accounts.vrchat
    feed.hydrate('vrchat')
    expect(feed.page({ scope: vrchat, filter: 'all' }).entries).toEqual([])

    saved.accounts.vrchat = 'vrchat:usr_me'
    feed.hydrate('vrchat')
    expect(people(feed.list())).toEqual(['usr_a'])
  })

  it("pages older entries than memory holds, and one friend's entries", () => {
    const { feed } = setup()
    const total = ACTIVITY_MAX_ENTRIES_PER_PLATFORM + ACTIVITY_PAGE_SIZE + 5
    bringOnline(feed, ...Array.from({ length: total }, (_, index) => `usr_${index}`))
    const live = feed.list()
    expect(live).toHaveLength(ACTIVITY_MAX_ENTRIES_PER_PLATFORM)
    const oldestLive = Math.min(...live.map((entry) => entry.id))

    const older = feed.page({
      scope: [{ platform: 'vrchat', beforeId: oldestLive }],
      filter: 'all'
    })
    expect(older.entries).toHaveLength(ACTIVITY_PAGE_SIZE)
    expect(older.hasMore).toBe(true)
    expect(older.entries[0]!.id).toBeLessThan(oldestLive)

    const last = feed.page({
      scope: [{ platform: 'vrchat', beforeId: older.entries.at(-1)!.id }],
      filter: 'all'
    })
    expect(last.entries).toHaveLength(5)
    expect(last.hasMore).toBe(false)

    const one = feed.page({
      scope: both,
      filter: 'all',
      friends: [{ platform: 'vrchat', friendId: 'usr_0' }]
    })
    expect(people(one.entries)).toEqual(['usr_0'])
    expect(one.hasMore).toBe(false)
  })

  it("reads a friend only under the account of the friend's own platform", () => {
    const { feed, restart } = setup()
    bringOnline(feed, 'same-id', 'usr_b')
    feed.seedRoster('chilloutvr', [cvrFriend('same-id', 'Kai')])
    feed.consume(cvrSnapshot([]))
    feed.consume(cvrSnapshot([{ platformUserId: 'same-id', instance: null }]))
    // From memory, and from the file alone.
    for (const reader of [feed, restart()]) {
      const platforms = (scope: ActivityPageCursor[], on: Platform[]): Platform[] =>
        reader
          .page({
            scope,
            filter: 'all',
            friends: on.map((platform) => ({ platform, friendId: 'same-id' }))
          })
          .entries.map((entry) => entry.platform)
      expect(platforms(both, ['vrchat'])).toEqual(['vrchat'])
      expect(platforms(both, ['vrchat', 'chilloutvr'])).toEqual(['chilloutvr', 'vrchat'])
      // A friend on a platform that is out of scope is not read.
      expect(platforms(vrchat, ['chilloutvr'])).toEqual([])
    }
  })

  it.each([
    ['the saved copy', true],
    ['memory', false]
  ])('reads a stretch longer than a page in one go, from %s', (_source, isSaving) => {
    const { feed, saved } = setup()
    saved.isSaving = isSaving
    bringOnline(
      feed,
      ...Array.from({ length: ACTIVITY_PAGE_SIZE + 20 }, (_, index) => `usr_${index}`)
    )
    const listed = feed.list().map((entry) => entry.id)
    const read = feed.page({
      scope: vrchat,
      filter: 'all',
      downTo: listed[ACTIVITY_PAGE_SIZE + 10]!
    })
    expect(read.entries.map((entry) => entry.id)).toEqual(listed.slice(0, ACTIVITY_PAGE_SIZE + 11))
    expect(read.hasMore).toBe(false)
  })

  it.each([
    ['the saved copy', true],
    ['memory', false]
  ])('finds entries by name, kind and inclusive dates in %s', (_source, isSaving) => {
    const { feed, saved, restart, advance } = setup()
    saved.isSaving = isSaving
    feed.seedRoster('vrchat', [
      vrcFriend('offline', null, 'usr_a'),
      vrcFriend('offline', null, 'usr_b', 'online', 'Bob')
    ])
    feed.consume(presence(vrcFriend('active', null, 'usr_a')))
    advance(1_000)
    feed.consume(presence(vrcFriend('active', null, 'usr_b', 'online', 'Bob')))
    advance(1_000)
    goOffline(feed, 'usr_a')

    const reader = isSaving ? restart() : feed
    const found = (
      query: { text?: string; from?: number; to?: number },
      filter: ActivityFilter = 'all'
    ): string[] =>
      reader
        .page({ scope: vrchat, filter, query })
        .entries.map((entry) => `${entry.displayName}:${entry.kind}`)
    expect(found({ text: 'ali' })).toEqual(['Alice:offline', 'Alice:online'])
    expect(found({ text: 'ali' }, 'offline')).toEqual(['Alice:offline'])
    expect(found({ from: 1_000_000, to: 1_000_000 })).toEqual(['Alice:online'])
    expect(found({ from: 1_002_000, to: 1_002_000 })).toEqual(['Alice:offline'])
    expect(found({ from: 1_000_001, to: 1_000_999 })).toEqual([])
    expect(saved.database.maxActivityId() > 0).toBe(isSaving)
  })

  it('pages from memory when nothing is saved, and saves it all once saving is on', () => {
    const { feed, saved } = setup()
    saved.isSaving = false
    bringOnline(feed, 'usr_a', 'usr_b')
    goOffline(feed, 'usr_a')

    const page = feed.page({
      scope: vrchat,
      filter: 'all',
      friends: [{ platform: 'vrchat', friendId: 'usr_a' }]
    })
    expect(page.entries.map((entry) => entry.kind)).toEqual(['offline', 'online'])
    expect(page.hasMore).toBe(false)
    expect(feed.page({ scope: vrchat, filter: 'offline' }).entries).toHaveLength(1)
    expect(
      feed.page({ scope: [{ platform: 'chilloutvr', beforeId: null }], filter: 'all' }).entries
    ).toEqual([])
    expect(savedKinds(saved)).toEqual([])

    saved.isSaving = true
    feed.saveAll()
    feed.saveAll()
    expect(savedKinds(saved)).toEqual(['offline', 'online', 'online'])
  })

  it('clears the saved entries of the shown kind, also those memory does not hold', () => {
    const { feed, saved, restart } = setup()
    bringOnline(feed, 'usr_a')
    goOffline(feed, 'usr_a')
    expect(savedKinds(saved)).toEqual(['offline', 'online'])

    const restarted = restart()
    restarted.clear(['vrchat'], 'offline')
    expect(savedKinds(saved)).toEqual(['online'])
    // What stays saved moves up into the list.
    expect(restarted.list().map((entry) => entry.kind)).toEqual(['online'])
  })

  it("never saves a hidden friend's world", () => {
    const { feed, saved } = setup()
    feed.seedRoster('vrchat', [vrcFriend('offline', null, 'usr_a', 'ask-me')])
    feed.consume(
      presence(vrcFriend('in-game', instance('wrld_1', '100', 'Private Room'), 'usr_a', 'ask-me'))
    )
    expect(saved.database.recentActivity('vrchat:usr_me', 10)).toMatchObject([
      { kind: 'online', worldName: null }
    ])
  })
})
