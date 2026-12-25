/**
 * Which alerts go out: what the user asked for, and Do not disturb. Alerts of
 * friends come here the way the app sends them, from the live events.
 */
import { describe, expect, it, vi } from 'vitest'
import type { InboxItem } from '@shared/inbox'
import type { BroadcastAdapterEvent } from '@shared/ipc'
import type { OwnStatus } from '@shared/ownProfile'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import type { Platform, PresenceState } from '@shared/types'
import { createShowAlert, type NativeAlert } from './friendNotifications'
import { cvrFriend, instanceInfo, vrcFriend } from '@shared/__testutils__/friends'
import { friendNews } from './services/__testutils__/friendNews'
import { MemoryJson } from './services/__testutils__/memoryJson'
import { AccountSession } from './services/accountSession'
import { FriendAlertPicks } from './services/friendAlertPicks'
import { FriendAlerts } from './services/friendAlerts'
import { SocialStore } from './services/socialStore'

vi.mock('electron', () => {
  const api = { Notification: class {}, app: {}, ipcMain: {}, shell: {} }
  return { default: api, ...api }
})

const NOW = 1_700_000_000_000
const ME = { platform: 'vrchat', accountId: 'usr_me' } as const

const FRIEND_ALERTS = {
  notifyFriendOnline: true,
  notifyFriendInGame: true,
  notifyFriendOffline: true
}

function setup({
  ownStatus = null,
  saved,
  ...chosen
}: Partial<Settings> & { ownStatus?: OwnStatus | null; saved?: unknown } = {}): {
  /** One friend is seen like this. */
  see: (platformUserId: string, state: PresenceState, platform?: Platform) => void
  show: (alert: NativeAlert) => boolean
  picks: FriendAlertPicks
  settings: Settings
  /** What went out: "online:usr_a", "hot-instance", "invite". */
  sent: string[]
} {
  const settings = { ...DEFAULT_SETTINGS, ...chosen }
  const session = new AccountSession()
  session.setAccount('vrchat', 'usr_me')
  session.setAccount('chilloutvr', 'me-1')
  const picks = new FriendAlertPicks(session, new SocialStore(session, new MemoryJson(saved)))
  const sent: string[] = []
  const show = createShowAlert({
    getSettings: () => settings,
    ownStatus: () => ownStatus,
    now: () => NOW,
    picks,
    deliver: (alert) => {
      if (alert.type === 'inbox') sent.push(alert.item.kind)
      else if (alert.type === 'hot-instance') sent.push(alert.type)
      else sent.push(`${alert.type}:${alert.platformUserId}`)
    }
  })
  const newsOf = friendNews(() => settings.hotInstanceThreshold)
  const alerts = new FriendAlerts({ notify: show, clock: () => 0 })
  const hear = (event: BroadcastAdapterEvent): void => alerts.consume(event, newsOf(event))
  hear({ type: 'friend-added', platform: 'chilloutvr', friend: cvrFriend() })
  return {
    see: (platformUserId, state, platform = 'vrchat') => {
      const instance = state === 'in-game' ? instanceInfo() : null
      if (platform === 'vrchat') {
        const friend = vrcFriend({ platformUserId, presence: { state }, instance })
        hear({ type: 'friend-presence', platform, friend })
        return
      }
      const entry = { platformUserId, presence: { state: 'in-game' as const }, instance }
      hear({ type: 'presence-snapshot', platform, entries: state === 'offline' ? [] : [entry] })
    },
    show,
    picks,
    settings,
    sent
  }
}

const inboxAlert = (kind: InboxItem['kind']): NativeAlert => ({
  type: 'inbox',
  item: {
    id: 'inv_1',
    platform: 'vrchat',
    kind,
    senderId: 'usr_c',
    senderName: 'Cy',
    worldName: null,
    receivedAt: NOW
  }
})

const hotAlert: NativeAlert = {
  type: 'hot-instance',
  platform: 'vrchat',
  instanceId: '100',
  friendCount: 3,
  worldName: 'The Great Pug'
}

/** The friend comes online, joins a world and goes offline. */
function visit(see: ReturnType<typeof setup>['see'], id: string, platform?: Platform): void {
  for (const state of ['offline', 'active', 'in-game', 'offline'] as const) see(id, state, platform)
}

describe('the switches for alerts', () => {
  it('has one for each thing a friend does, read when they do it', () => {
    const { see, settings, sent } = setup()
    visit(see, 'usr_a')
    expect(sent).toEqual([])

    settings.notifyFriendInGame = true
    visit(see, 'usr_a')
    expect(sent).toEqual(['in-game:usr_a'])

    Object.assign(settings, FRIEND_ALERTS)
    visit(see, 'usr_b')
    expect(sent.slice(1)).toEqual(['online:usr_b', 'in-game:usr_b', 'offline:usr_b'])
  })

  it('has one for hot instances, apart from the Dashboard section', () => {
    const { show, settings } = setup({ hotInstancesEnabled: true })
    expect(show(hotAlert)).toBe(false)
    Object.assign(settings, { hotInstancesEnabled: false, notifyHotInstance: true })
    expect(show(hotAlert)).toBe(true)
  })

  it('has one for invites with invite requests, and one for friend requests', () => {
    const kinds = ['invite', 'invite-request', 'friend-request'] as const
    const allowed = (chosen: Partial<Settings>): boolean[] => {
      const { show } = setup(chosen)
      return kinds.map((kind) => show(inboxAlert(kind)))
    }
    expect(allowed({})).toEqual([false, false, false])
    expect(allowed({ notifyInvites: true })).toEqual([true, true, false])
    expect(allowed({ notifyFriendRequests: true })).toEqual([false, false, true])
  })
})

describe('the choices for a friend', () => {
  it('sends alerts of picked friends only when the user wants that, on both platforms', () => {
    const { see, show, settings, picks, sent } = setup({
      ...FRIEND_ALERTS,
      friendAlertScope: 'picked',
      notifyHotInstance: true
    })
    visit(see, 'usr_a')
    visit(see, 'cvr-1', 'chilloutvr')
    expect(sent).toEqual([])
    // About a group, not about a friend.
    expect(show(hotAlert)).toBe(true)

    // Picked while VRX runs: the next thing they do.
    picks.set(ME, ['usr_a'], 'picked', true)
    picks.set({ platform: 'chilloutvr', accountId: 'me-1' }, ['cvr-1'], 'picked', true)
    see('usr_a', 'active')
    see('cvr-1', 'in-game', 'chilloutvr')
    see('usr_b', 'offline')
    see('usr_b', 'active')
    expect(sent.slice(1)).toEqual(['online:usr_a', 'in-game:cvr-1'])

    settings.friendAlertScope = 'everyone'
    see('usr_b', 'offline')
    expect(sent.at(-1)).toBe('offline:usr_b')
  })

  it('leaves out what is off for one friend, and never brings back what is off for all', () => {
    const { see, settings, picks, sent } = setup(FRIEND_ALERTS)
    picks.set(ME, ['usr_a'], 'in-game', false)
    picks.set(ME, ['usr_a'], 'offline', false)
    // Straight into a world: "came online" stands in for the "joined" that is off.
    for (const state of ['offline', 'in-game', 'offline'] as const) see('usr_a', state)
    visit(see, 'usr_b')
    expect(sent).toEqual(['online:usr_a', 'online:usr_b', 'in-game:usr_b', 'offline:usr_b'])

    settings.notifyFriendOnline = false
    picks.set(ME, ['usr_a'], 'online', true)
    see('usr_a', 'active')
    expect(sent).toHaveLength(4)
  })

  it('takes a file from before these choices for everything on, and nobody past the mute', () => {
    const { see, picks, sent } = setup({
      ...FRIEND_ALERTS,
      saved: {
        storeFormatVersion: 1,
        accounts: {
          'vrchat:usr_me': {
            socialPrefs: {
              schemaVersion: 1,
              platform: 'vrchat',
              platformAccountId: 'usr_me',
              data: { followedFriendIds: ['usr_a'] }
            }
          }
        }
      }
    })
    expect(picks.isPicked('vrchat', 'usr_a')).toBe(true)
    expect(picks.bypassesDoNotDisturb('vrchat', 'usr_a')).toBe(false)
    visit(see, 'usr_a')
    expect(sent).toEqual(['online:usr_a', 'in-game:usr_a', 'offline:usr_a'])
  })
})

describe('Do not disturb', () => {
  it.each<[string, Partial<Settings>, OwnStatus | null]>([
    ['until switched off', { doNotDisturb: 'until-off' }, null],
    ['for an hour', { doNotDisturb: '1h', doNotDisturbUntil: NOW + 1 }, null],
    ['while following a status that says so', { doNotDisturbFollowStatus: true }, 'dnd']
  ])('holds back everything %s, except about friends who may go past it', (_, mute, ownStatus) => {
    const { see, show, picks, sent } = setup({
      ...FRIEND_ALERTS,
      notifyInvites: true,
      notifyHotInstance: true,
      ...mute,
      ownStatus
    })
    picks.set(ME, ['usr_a'], 'bypass', true)
    picks.set(ME, ['usr_a'], 'offline', false)
    visit(see, 'usr_a')
    visit(see, 'usr_b')
    expect([show(inboxAlert('invite')), show(hotAlert)]).toEqual([false, false])
    // Going past the mute brings back nothing that is off for them.
    expect(sent).toEqual(['online:usr_a', 'in-game:usr_a'])
  })

  it('is over when its time is', () => {
    const { see, sent } = setup({ ...FRIEND_ALERTS, doNotDisturb: '1h', doNotDisturbUntil: NOW })
    visit(see, 'usr_a')
    expect(sent).toHaveLength(3)
  })
})
