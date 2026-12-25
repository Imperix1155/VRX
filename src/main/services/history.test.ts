/**
 * When history is saved, deleted and announced, over a real file. What each
 * list records is tested beside that list.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACTIVITY_PRUNE_INTERVAL_MS, ACTIVITY_PUSH_COALESCE_MS } from '@shared/constants'
import { DEFAULT_SETTINGS } from '@shared/settings'
import type { InstanceInfo, Platform, VrcFriend } from '@shared/types'
import { History, type HistoryOptions } from './history'
import { HISTORY_FILE_NAME, HistoryDatabase } from './historyDatabase'
import { VRCHAT_LOG_INTERVAL_MS } from './vrchatGameLog'

const DAY_MS = 86_400_000
const KEY = 'vrchat:usr_me'

let dir: string
let gameLogs: string
let now: number
let settings: ReturnType<HistoryOptions['settings']>
let isSettingsFallback: boolean
let accounts: Record<Platform, string | null>
const onChanged = vi.fn()
const running = new Set<History>()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vrx-history-'))
  gameLogs = join(dir, 'game-logs')
  now = 1_000 * DAY_MS
  settings = { showActivityPage: true, activityKeepFor: '90d' }
  isSettingsFallback = false
  accounts = { vrchat: 'usr_me', chilloutvr: 'me-1' }
  onChanged.mockClear()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
})

afterEach(() => {
  for (const history of running) quit(history)
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

/** VRX starting over the same file, and then its accounts signing in. */
function launch(): History {
  const history = new History({
    database: new HistoryDatabase({ path: join(dir, HISTORY_FILE_NAME) }),
    accountId: (platform) => accounts[platform],
    settings: () => settings,
    isSettingsFallback: () => isSettingsFallback,
    friendName: () => null,
    cvrRoomMembers: () => null,
    vrchatLogDirectories: [gameLogs],
    isVrchatRunning: () => Promise.resolve(true),
    onChanged,
    now: () => now,
    clock: () => now
  })
  running.add(history)
  history.start()
  history.signedIn()
  return history
}

function quit(history: History): void {
  running.delete(history)
  history.stop()
  history.database.close()
}

/** The settings as the window just saved them. */
function choose(history: History, changes: Partial<typeof settings>): void {
  settings = { ...settings, ...changes }
  history.settingsApplied()
}

const FRIENDS = ['usr_a', 'usr_b', 'usr_c']

function friend(platformUserId: string, state: VrcFriend['presence']['state']): VrcFriend {
  return {
    platformUserId,
    platform: 'vrchat',
    displayName: platformUserId,
    avatarUrl: null,
    presence: { state },
    instance: null,
    status: 'online',
    statusDescription: null,
    trustRank: null
  }
}

/** The friends list is read, and one friend on it comes online. */
function comesOnline(history: History, platformUserId: string): void {
  history.rosterRead(
    'vrchat',
    FRIENDS.map((id) => friend(id, 'offline')),
    'complete'
  )
  history.activity.consume({
    type: 'friend-presence',
    platform: 'vrchat',
    friend: friend(platformUserId, 'active')
  })
}

/** ChilloutVR says which room the user is in. */
function isInRoom(history: History, room: string): void {
  const instance: InstanceInfo = {
    worldId: `world-${room}`,
    instanceId: room,
    worldName: room,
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
  history.cvrRooms.consume({
    type: 'presence-snapshot',
    platform: 'chilloutvr',
    entries: [{ platformUserId: 'me-1', presence: { state: 'in-game' }, instance }]
  })
}

/** Who the Activity page names, newest first. */
const listed = (history: History): string[] =>
  history.activity
    .list({ platforms: ['vrchat', 'chilloutvr'], filter: 'all', count: 100 })
    .rows.map((entry) => entry.platformUserId)

/** Who the file names. */
const saved = ({ database }: History): string[] =>
  database
    .newestActivity({
      accounts: [{ accountKey: KEY, friends: null }],
      kinds: null,
      limit: 100
    })
    .map((row) => row.platformUserId)

const savedFriends = (history: History): string[] =>
  history.database.savedFriends(KEY).map((row) => row.platformUserId)

const rooms = (history: History, platform: Platform = 'chilloutvr'): Array<string | null> =>
  history.rooms
    .list({ platforms: [platform], count: 100 })
    .rows.map((visit) => (visit.current ? `${visit.worldName} (now)` : visit.worldName))

describe('what Kept keeps', () => {
  it('is 90 days unless the user says otherwise', () => {
    expect(DEFAULT_SETTINGS.activityKeepFor).toBe('90d')
  })

  it.each([
    ['30d', 10, 40],
    ['90d', 40, 100],
    ['1y', 100, 400]
  ] as const)('%s deletes what is older: at a launch, and while VRX runs', (keepFor, kept, old) => {
    settings.activityKeepFor = keepFor
    const first = launch()
    now -= (old - kept) * DAY_MS
    comesOnline(first, 'usr_a')
    isInRoom(first, 'Old')
    now += (old - kept) * DAY_MS
    comesOnline(first, 'usr_b')
    isInRoom(first, 'New')
    now += kept * DAY_MS
    // Closing deletes nothing.
    quit(first)

    const second = launch()
    expect(saved(second)).toEqual(['usr_b'])
    expect(listed(second)).toEqual(['usr_b'])
    expect(rooms(second)).toEqual(['New'])
    // "Friends since" is only worth having if it stays.
    expect(savedFriends(second)).toEqual(FRIENDS)

    comesOnline(second, 'usr_c')
    vi.advanceTimersByTime(ACTIVITY_PUSH_COALESCE_MS)
    now += (old - kept) * DAY_MS
    onChanged.mockClear()
    vi.advanceTimersByTime(ACTIVITY_PRUNE_INTERVAL_MS)
    expect(saved(second)).toEqual(['usr_c'])
    expect(listed(second)).toEqual(['usr_c'])
    expect(rooms(second)).toEqual([])
    expect(onChanged).toHaveBeenCalled()
  })

  it('forever deletes nothing by age', () => {
    settings.activityKeepFor = 'forever'
    const first = launch()
    comesOnline(first, 'usr_a')
    isInRoom(first, 'Old')
    now += 4_000 * DAY_MS
    quit(first)
    const second = launch()
    expect(saved(second)).toEqual(['usr_a'])
    expect(rooms(second)).toEqual(['Old'])
    expect(second.cutoff()).toBeNull()
  })

  it('takes a shorter choice at once, and never saves again what that deleted', () => {
    const history = launch()
    comesOnline(history, 'usr_a')
    now += 60 * DAY_MS
    comesOnline(history, 'usr_b')
    choose(history, { activityKeepFor: '30d' })
    expect(saved(history)).toEqual(['usr_b'])
    expect(listed(history)).toEqual(['usr_b'])

    choose(history, { activityKeepFor: 'forever' })
    expect(saved(history)).toEqual(['usr_b'])
  })

  it('deletes what a shorter choice says once a locked file is free, whatever follows', () => {
    const history = launch()
    comesOnline(history, 'usr_a')
    now += 60 * DAY_MS
    comesOnline(history, 'usr_b')
    const other = new DatabaseSync(join(dir, HISTORY_FILE_NAME))
    other.exec('BEGIN IMMEDIATE')
    choose(history, { activityKeepFor: '30d' })
    choose(history, { activityKeepFor: 'forever' })
    comesOnline(history, 'usr_c')
    other.exec('ROLLBACK')
    other.close()

    expect(listed(history)).toEqual(['usr_c', 'usr_b'])
    // What happened meanwhile is saved with the next tidy-up.
    expect(saved(history)).toEqual(['usr_b'])
    vi.advanceTimersByTime(ACTIVITY_PRUNE_INTERVAL_MS)
    expect(saved(history)).toEqual(['usr_c', 'usr_b'])
  })

  it('"until VRX closes" deletes everything saved, and lists what follows until then', () => {
    const history = launch()
    comesOnline(history, 'usr_a')
    isInRoom(history, 'Museum')
    choose(history, { activityKeepFor: 'session' })
    expect(history.isKept()).toBe(false)
    comesOnline(history, 'usr_b')
    isInRoom(history, 'Beach')
    expect(listed(history)).toEqual(['usr_b'])
    expect([saved(history), savedFriends(history), rooms(history)]).toEqual([[], [], []])

    quit(history)
    expect(listed(launch())).toEqual([])
  })

  it('saves what the lists hold once saving comes on, and the room the user is in', () => {
    settings.activityKeepFor = 'session'
    const history = launch()
    now += 1_000
    comesOnline(history, 'usr_a')
    isInRoom(history, 'Museum')
    choose(history, { activityKeepFor: '90d' })
    expect(saved(history)).toEqual(['usr_a'])
    expect(savedFriends(history)).toEqual(FRIENDS)
    isInRoom(history, 'Museum')
    expect(rooms(history)).toEqual(['Museum (now)'])

    // Off and on between two lists: the room begins anew.
    choose(history, { activityKeepFor: 'session' })
    choose(history, { activityKeepFor: '90d' })
    expect(rooms(history)).toEqual([])
    now += 1_000
    isInRoom(history, 'Museum')
    expect(rooms(history)).toEqual(['Museum (now)'])
  })

  it("reads VRChat's log from its start whenever what was saved of it went", async () => {
    const line = (second: number, message: string): string => {
      const pad = (value: number): string => String(value).padStart(2, '0')
      const at = new Date(now + second * 1_000)
      const day = [at.getFullYear(), pad(at.getMonth() + 1), pad(at.getDate())].join('.')
      const time = [pad(at.getHours()), pad(at.getMinutes()), pad(at.getSeconds())].join(':')
      return `${day} ${time} Debug      -  [Behaviour] ${message}\n`
    }
    mkdirSync(gameLogs)
    writeFileSync(
      join(gameLogs, 'output_log_2026-01-01_00-00-00.txt'),
      [
        line(1, 'User Authenticated: Me (usr_me)'),
        line(2, 'Entering Room: Pug Lounge'),
        line(3, 'Joining wrld_a:1~region(us)'),
        line(4, 'OnPlayerJoined usr_a (usr_a)')
      ].join('')
    )
    settings.activityKeepFor = 'session'
    const history = launch()
    await vi.advanceTimersByTimeAsync(VRCHAT_LOG_INTERVAL_MS)
    expect(rooms(history, 'vrchat')).toEqual([])
    const isRead = (): Promise<void> => {
      vi.advanceTimersByTime(VRCHAT_LOG_INTERVAL_MS)
      return vi.waitFor(() => expect(rooms(history, 'vrchat')).toEqual(['Pug Lounge (now)']))
    }

    choose(history, { activityKeepFor: 'forever' })
    const empty = join(dir, 'empty.sqlite3')
    history.database.job(() => true).backupTo(empty)
    await isRead()
    expect(history.friendFacts('vrchat', 'usr_a').met).toMatchObject({ times: 1 })

    history.database.job(() => true).restoreFrom(empty)
    history.restored()
    expect(rooms(history, 'vrchat')).toEqual([])
    await isRead()

    // The same account, signed in again while it is still in the room.
    history.clearPlatform('vrchat')
    history.signedIn()
    expect(rooms(history, 'vrchat')).toEqual(['Pug Lounge'])
    await isRead()
  })
})

describe('a settings file that cannot be read', () => {
  it('leaves the file as it is until the real choice is known', () => {
    const before = launch()
    comesOnline(before, 'usr_a')
    isInRoom(before, 'Museum')
    quit(before)

    // Defaults stand in, with Kept at Forever (services/settings.ts).
    settings = { showActivityPage: true, activityKeepFor: 'forever' }
    isSettingsFallback = true
    now += 500 * DAY_MS
    const history = launch()
    comesOnline(history, 'usr_b')
    isInRoom(history, 'Beach')
    expect(listed(history)).toEqual(['usr_b', 'usr_a'])
    expect([saved(history), rooms(history)]).toEqual([['usr_a'], ['Museum']])
    // A choice made meanwhile is not saved either, so it deletes nothing.
    choose(history, { activityKeepFor: 'session' })
    choose(history, { activityKeepFor: '1y' })
    comesOnline(history, 'usr_c')
    expect(listed(history)).toEqual(['usr_c', 'usr_b', 'usr_a'])
    expect([saved(history), rooms(history)]).toEqual([['usr_a'], ['Museum']])
    // Nor may an import or a restore write to it.
    expect(history.isInFile()).toBe(false)

    // The next save could read the file again.
    isSettingsFallback = false
    choose(history, {})
    expect(saved(history)).toEqual(['usr_c', 'usr_b'])
    isInRoom(history, 'Beach')
    expect(rooms(history)).toEqual(['Beach (now)'])
  })

  it('leaves nothing behind when the choice turns out to be to save nothing', () => {
    settings = { showActivityPage: true, activityKeepFor: 'forever' }
    isSettingsFallback = true
    const history = launch()
    comesOnline(history, 'usr_a')
    isSettingsFallback = false
    choose(history, { showActivityPage: false })
    expect([listed(history), saved(history), savedFriends(history)]).toEqual([[], [], []])
  })
})

describe('the Activity page switched off', () => {
  it('forgets everything, and records nothing until it is on again', () => {
    const history = launch()
    comesOnline(history, 'usr_a')
    isInRoom(history, 'Museum')
    choose(history, { showActivityPage: false })
    expect([history.isKept(), history.isInFile()]).toEqual([false, false])
    const nothing = [[], [], [], []]
    const held = (): string[][] => [
      listed(history),
      saved(history),
      savedFriends(history),
      rooms(history).map(String)
    ]
    expect(held()).toEqual(nothing)
    comesOnline(history, 'usr_b')
    isInRoom(history, 'Beach')
    expect(held()).toEqual(nothing)

    now += 1_000
    choose(history, { showActivityPage: true })
    expect(held()).toEqual(nothing)
    comesOnline(history, 'usr_c')
    isInRoom(history, 'Beach')
    expect(held()).toEqual([['usr_c'], ['usr_c'], FRIENDS, ['Beach (now)']])
  })

  it('begins each room anew once it is on, whichever platform says so first', () => {
    const history = launch()
    const enters = (at: number): void =>
      history.rooms.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at })
    enters(now)
    choose(history, { showActivityPage: false })
    choose(history, { showActivityPage: true })
    now += 1_000
    isInRoom(history, 'Museum')
    enters(now)
    expect(rooms(history)).toEqual(['Museum (now)'])
    const { rows } = history.rooms.list({ platforms: ['chilloutvr'], count: 100 })
    expect(rows).toEqual([expect.objectContaining({ leftAt: null })])
  })

  it('empties a file that could not be reached then, at the next launch', () => {
    const history = launch()
    comesOnline(history, 'usr_a')
    isInRoom(history, 'Museum')
    quit(history)
    settings = { showActivityPage: false, activityKeepFor: 'forever' }
    const next = launch()
    expect([listed(next), saved(next), savedFriends(next), rooms(next)]).toEqual([[], [], [], []])
  })
})

describe('accounts', () => {
  it('shows each account only its own history, and ends the room it was in', () => {
    const history = launch()
    comesOnline(history, 'usr_a')
    isInRoom(history, 'Museum')

    const cvr = accounts.chilloutvr
    accounts = { vrchat: 'usr_other', chilloutvr: null }
    history.clearPlatform('vrchat')
    history.clearPlatform('chilloutvr')
    history.signedIn()
    expect(listed(history)).toEqual([])
    expect(rooms(history)).toEqual([])
    expect(history.friendFacts('vrchat', 'usr_a')).toMatchObject({ since: null, met: null })
    comesOnline(history, 'usr_b')
    expect(listed(history)).toEqual(['usr_b'])

    accounts = { vrchat: 'usr_me', chilloutvr: cvr }
    history.clearPlatform('vrchat')
    history.signedIn()
    expect(listed(history)).toEqual(['usr_a'])
    expect(rooms(history)).toEqual(['Museum'])
    now += 1_000
    isInRoom(history, 'Museum')
    expect(rooms(history)).toEqual(['Museum (now)', 'Museum'])
  })
})

describe('Clear', () => {
  it('forgets what its page shows, in the list and in the file', () => {
    const history = launch()
    comesOnline(history, 'usr_a')
    isInRoom(history, 'Museum')
    history.clearActivity(['vrchat'], 'offline')
    history.clearActivity(['chilloutvr'], 'all')
    history.clearRooms(['vrchat'])
    expect([listed(history), saved(history), rooms(history)]).toEqual([
      ['usr_a'],
      ['usr_a'],
      ['Museum (now)']
    ])
    history.clearActivity(['vrchat'], 'online')
    history.clearRooms(['chilloutvr'])
    expect([listed(history), saved(history), rooms(history)]).toEqual([[], [], []])
    expect(savedFriends(history)).toEqual(FRIENDS)
  })
})

describe('history that was replaced', () => {
  it('starts over from a restored backup', () => {
    const history = launch()
    comesOnline(history, 'usr_a')
    isInRoom(history, 'Beach')
    const { database } = history
    const since = now - 500 * DAY_MS
    database.job(() => true).importFriendSince(KEY, 'usr_a', since)
    const backup = join(dir, 'backup.sqlite3')
    database.job(() => true).backupTo(backup)
    now += 60 * DAY_MS
    history.clearRooms(['chilloutvr'])
    now += 1_000
    comesOnline(history, 'usr_b')
    isInRoom(history, 'Museum')
    const newestId = (): number =>
      history.activity.list({ platforms: ['vrchat'], filter: 'all', count: 1 }).rows[0]!.id
    const highest = newestId()

    database.job(() => true).restoreFrom(backup)
    history.restored()
    expect(listed(history)).toEqual(['usr_a'])
    expect(history.friendFacts('vrchat', 'usr_a')).toMatchObject({ since })
    // The room the user is in now is not the one the backup brought.
    expect(rooms(history)).toEqual(['Beach'])
    isInRoom(history, 'Museum')
    expect(rooms(history)).toEqual(['Museum (now)', 'Beach'])
    comesOnline(history, 'usr_c')
    expect(newestId()).toBeGreaterThan(highest)

    // A backup can hold more than the choice keeps.
    now += 60 * DAY_MS
    database.job(() => true).restoreFrom(backup)
    history.restored()
    expect([listed(history), saved(history), rooms(history)]).toEqual([[], [], []])
  })

  it('takes in the friendship days an import brought', () => {
    const history = launch()
    comesOnline(history, 'usr_a')
    const since = now - 500 * DAY_MS
    history.database.job(() => true).importFriendSince(KEY, 'usr_a', since)
    history.imported()
    expect(history.friendFacts('vrchat', 'usr_a')).toMatchObject({ since, sinceKnown: true })
  })
})

describe('telling the windows', () => {
  it('waits a moment for more when something is added', () => {
    const history = launch()
    onChanged.mockClear()
    comesOnline(history, 'usr_a')
    comesOnline(history, 'usr_b')
    isInRoom(history, 'Museum')
    expect(onChanged).not.toHaveBeenCalled()
    vi.advanceTimersByTime(ACTIVITY_PUSH_COALESCE_MS)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it.each<[string, (history: History) => void]>([
    ['Clear', (history) => history.clearActivity(['vrchat'], 'all')],
    ["the instance log's Clear", (history) => history.clearRooms(['chilloutvr'])],
    ['another Kept choice', (history) => choose(history, { activityKeepFor: '30d' })],
    ['the page going off', (history) => choose(history, { showActivityPage: false })],
    ['an account going', (history) => history.clearPlatform('vrchat')],
    ['an account coming', (history) => history.signedIn()],
    ['a restore', (history) => history.restored()],
    ['an import', (history) => history.imported()]
  ])('says %s at once, and once', (_label, act) => {
    const history = launch()
    comesOnline(history, 'usr_a')
    isInRoom(history, 'Museum')
    onChanged.mockClear()
    act(history)
    expect(onChanged).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(ACTIVITY_PUSH_COALESCE_MS)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('stops with the app', () => {
    const history = launch()
    comesOnline(history, 'usr_a')
    onChanged.mockClear()
    quit(history)
    expect(vi.getTimerCount()).toBe(0)
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('says nothing about a setting that is not about history', () => {
    const history = launch()
    onChanged.mockClear()
    history.settingsApplied()
    expect(onChanged).not.toHaveBeenCalled()
  })
})
