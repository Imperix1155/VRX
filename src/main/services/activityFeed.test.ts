import { describe, expect, it, vi } from 'vitest'
import type {
  AdapterEvent,
  CvrFriend,
  Friend,
  InstanceInfo,
  Platform,
  VrcFriend
} from '@shared/types'
import type { ActivityEntry, ActivityKind, ActivityListRequest } from '@shared/activity'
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
  it('records online into a world as one entry, then moves and going offline', () => {
    const { feed, advance } = setup()
    feed.seedRoster('vrchat', [vrcFriend('offline')])

    feed.consume(presence(vrcFriend('in-game', instance('wrld_1', '100', 'Pug Lounge'))))
    advance(1000)
    feed.consume(presence(vrcFriend('in-game', instance('wrld_2', '200', 'Night Market'))))
    advance(1000)
    feed.consume({ type: 'friend-offline', platform: 'vrchat', platformUserId: 'usr_a' })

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

    expect(listed(feed).map(({ kind, worldName }) => [kind, worldName])).toEqual([['online', null]])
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
    expect(listed(feed)[0]?.worldName).toBe('Pug Lounge')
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
    expect(listed(feed)[0]).toMatchObject({ displayName: 'Bob', worldName: null })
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
    expect(listed(feed)).toMatchObject([
      { kind: 'online', platform: 'chilloutvr', displayName: 'Kai', worldName: null }
    ])

    feed.consume(
      cvrSnapshot([{ platformUserId: 'cvr-1', instance: instance('w-1', 'i-1', 'Sunset Bay') }])
    )
    expect(listed(feed)).toMatchObject([{ kind: 'online', worldName: 'Sunset Bay' }])

    feed.consume(cvrSnapshot([]))
    expect(listed(feed).map((entry) => entry.kind)).toEqual(['offline', 'online'])
  })

  it('keeps every transition in a burst, unlike the rate-limited toasts', () => {
    const { feed } = setup()
    const ids = Array.from({ length: 10 }, (_, i) => `usr_${i}`)
    feed.seedRoster(
      'vrchat',
      ids.map((id) => vrcFriend('offline', null, id))
    )
    for (const id of ids) feed.consume(presence(vrcFriend('active', null, id)))
    expect(listed(feed)).toHaveLength(10)
  })

  it('records nothing while turned off, and picks up cleanly when turned back on', () => {
    const { feed, onChanged, setEnabled } = setup(false)
    feed.seedRoster('vrchat', [vrcFriend('offline')])
    feed.consume(presence(vrcFriend('active')))
    expect(listed(feed)).toEqual([])
    expect(onChanged).not.toHaveBeenCalled()

    setEnabled(true)
    feed.consume({ type: 'friend-offline', platform: 'vrchat', platformUserId: 'usr_a' })
    expect(listed(feed).map((entry) => entry.kind)).toEqual(['offline'])
  })

  it('clears only the platforms and the kind the page shows', () => {
    const { feed } = setup()
    feed.seedRoster('vrchat', [vrcFriend('offline')])
    feed.seedRoster('chilloutvr', [cvrFriend('cvr-1', 'Kai')])
    feed.consume(presence(vrcFriend('active')))
    feed.consume({ type: 'friend-offline', platform: 'vrchat', platformUserId: 'usr_a' })
    feed.consume(cvrSnapshot([]))
    feed.consume(cvrSnapshot([{ platformUserId: 'cvr-1', instance: null }]))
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
    feed.seedRoster('vrchat', [vrcFriend('active')])
    feed.consume(presence(vrcFriend('active')))
    feed.consume({ type: 'connection', platform: 'vrchat', health: 'live' })
    feed.consume({ type: 'roster-changed', platform: 'chilloutvr' })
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
    feed.seedRoster('vrchat', [vrcFriend('offline', null, 'usr_a')])
    feed.consume(presence(vrcFriend('in-game', instance('wrld_1', '100', null), 'usr_a')))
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
    feed.consume({
      type: 'world-metadata',
      platform: 'vrchat',
      worldId: 'wrld_1',
      worldName: 'Pug Lounge',
      thumbnailUrl: null
    })
    expect(listed(feed)).toMatchObject([{ id, displayName: 'Restored', worldName: null }])
  })

  it.each([
    ['saved', true],
    ['not saved', false]
  ])('shows each account only its own entries, %s, and nothing while signed out', (_, isSaving) => {
    const { feed, saved, onChanged } = setup()
    saved.isSaving = isSaving
    bringOnline(feed, 'usr_a')

    feed.clearPlatform('vrchat')
    saved.accounts.vrchat = 'vrchat:usr_other'
    expect(people(feed)).toEqual([])
    bringOnline(feed, 'usr_z')
    expect(people(feed)).toEqual(['usr_z'])

    feed.clearPlatform('vrchat')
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
    feed.seedRoster('chilloutvr', [cvrFriend('same-id', 'Kai')])
    feed.consume(cvrSnapshot([]))
    feed.consume(cvrSnapshot([{ platformUserId: 'same-id', instance: null }]))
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
    feed.seedRoster('vrchat', [
      vrcFriend('offline', null, 'usr_a'),
      vrcFriend('offline', null, 'usr_b', 'online', 'Bob')
    ])
    feed.consume(presence(vrcFriend('active', null, 'usr_a')))
    advance(1_000)
    feed.consume(presence(vrcFriend('active', null, 'usr_b', 'online', 'Bob')))
    advance(1_000)
    goOffline(feed, 'usr_a')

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
    feed.consume(presence(vrcFriend('in-game', instance('wrld_1', '100', null))))
    const before = listed(feed)
    expect(before.map((entry) => entry.kind)).toEqual(['world', 'online'])
    expect(savedKinds(saved)).toEqual([])

    saved.isSaving = true
    feed.save()
    feed.save()
    expect(savedKinds(saved)).toEqual(['world', 'online'])
    expect(listed(feed)).toEqual(before)

    feed.consume({
      type: 'world-metadata',
      platform: 'vrchat',
      worldId: 'wrld_1',
      worldName: 'Pug Lounge',
      thumbnailUrl: null
    })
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

  it("never saves a hidden friend's world", () => {
    const { feed, saved } = setup()
    feed.seedRoster('vrchat', [vrcFriend('offline', null, 'usr_a', 'ask-me')])
    feed.consume(
      presence(vrcFriend('in-game', instance('wrld_1', '100', 'Private Room'), 'usr_a', 'ask-me'))
    )
    expect(savedKinds(saved)).toEqual(['online'])
    expect(listed(feed)[0]?.worldName).toBeNull()
  })
})
