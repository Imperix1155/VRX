import { beforeEach, describe, expect, it } from 'vitest'
import { AccountSession } from './accountSession'
import { SOCIAL_LIST_MAX, SocialStore } from './socialStore'
import { FriendAlertPicks } from './friendAlertPicks'
import { MemoryJson } from './__testutils__/memoryJson'

const VRC = { platform: 'vrchat', accountId: 'usr_me' } as const
const CVR = { platform: 'chilloutvr', accountId: 'cvr-me' } as const

/** The file as VRX has written it since friends could be picked. */
const savedPicks = (followedFriendIds: string[]): unknown => ({
  storeFormatVersion: 1,
  accounts: {
    'vrchat:usr_me': {
      socialPrefs: {
        schemaVersion: 1,
        platform: 'vrchat',
        platformAccountId: 'usr_me',
        data: { followedFriendIds }
      }
    }
  }
})

describe('FriendAlertPicks', () => {
  let accountSession: AccountSession
  let storage: MemoryJson
  let picks: FriendAlertPicks

  /** Reads the file anew, as after a restart. */
  const load = (): FriendAlertPicks =>
    new FriendAlertPicks(accountSession, new SocialStore(accountSession, storage))

  beforeEach(() => {
    accountSession = new AccountSession()
    accountSession.setAccount('vrchat', 'usr_me')
    storage = new MemoryJson()
    picks = load()
  })

  it('knows and changes nothing for an account that is not signed in', () => {
    picks.set(VRC, ['usr_a'], 'picked', true)
    accountSession.setAccount('vrchat', null)
    expect(picks.list(VRC)).toBeNull()
    expect(picks.isPicked('vrchat', 'usr_a')).toBe(false)
    expect(picks.set(VRC, ['usr_b'], 'picked', true)).toEqual({ ok: false, reason: 'stale' })
    expect(storage.writes).toBe(1)
  })

  it('picks and unpicks a friend for the signed-in account on each platform', () => {
    accountSession.setAccount('chilloutvr', 'cvr-me')
    expect(picks.set(VRC, ['usr_a'], 'picked', true)).toEqual({ ok: true })
    expect(picks.set(CVR, ['cvr-a'], 'picked', true)).toEqual({ ok: true })
    expect(picks.isPicked('vrchat', 'usr_a')).toBe(true)
    expect(picks.isPicked('chilloutvr', 'cvr-a')).toBe(true)
    expect(picks.isPicked('vrchat', 'cvr-a')).toBe(false)
    expect(picks.list(VRC)).toEqual({ picked: ['usr_a'], bypass: [], off: {} })

    expect(picks.set(VRC, ['usr_a'], 'picked', false)).toEqual({ ok: true })
    expect(picks.isPicked('vrchat', 'usr_a')).toBe(false)
    expect(picks.isPicked('chilloutvr', 'cvr-a')).toBe(true)
  })

  it('keeps each account separate and survives a restart', () => {
    picks.set(VRC, ['usr_a'], 'picked', true)

    accountSession.setAccount('vrchat', 'usr_other')
    expect(picks.isPicked('vrchat', 'usr_a')).toBe(false)
    expect(picks.list({ ...VRC, accountId: 'usr_other' })).toEqual({
      picked: [],
      bypass: [],
      off: {}
    })

    accountSession.setAccount('vrchat', 'usr_me')
    expect(picks.isPicked('vrchat', 'usr_a')).toBe(true)
    expect(load().isPicked('vrchat', 'usr_a')).toBe(true)
  })

  it('writes several friends in one save, and nothing when nothing changes', () => {
    expect(picks.set(VRC, ['a', 'b', 'c'], 'picked', true)).toEqual({ ok: true })
    expect(picks.set(VRC, ['a', 'b'], 'picked', true)).toEqual({ ok: true })
    expect(storage.writes).toBe(1)
    expect(picks.set(VRC, ['a', 'c'], 'picked', false)).toEqual({ ok: true })
    expect(picks.list(VRC)?.picked).toEqual(['b'])
    expect(storage.writes).toBe(2)
  })

  it('stops at the cap instead of growing the file without bound', () => {
    storage.value = savedPicks(Array.from({ length: SOCIAL_LIST_MAX }, (_, i) => `u${i}`))
    const full = load()
    expect(full.set(VRC, ['usr_new'], 'picked', true)).toEqual({ ok: false, reason: 'full' })
    expect(full.set(VRC, ['u0'], 'picked', false)).toEqual({ ok: true })
  })

  it('keeps alerts going while the file cannot be read, and changes nothing', () => {
    storage.readError = new Error('locked')
    const locked = load()
    expect(locked.isTypeEnabled('vrchat', 'usr_a', 'online')).toBe(true)
    expect(locked.isPicked('vrchat', 'usr_a')).toBe(false)
    expect(locked.bypassesDoNotDisturb('vrchat', 'usr_a')).toBe(false)
    expect(() => locked.list(VRC)).toThrow('locked')
    expect(locked.set(VRC, ['usr_a'], 'picked', true)).toEqual({ ok: false, reason: 'invalid' })
    expect(storage.writes).toBe(0)
  })

  it('alerts about every kind until one is turned off, and remembers that and a bypass', () => {
    storage.value = savedPicks(['usr_a'])
    const loaded = load()
    for (const kind of ['online', 'in-game', 'offline'] as const) {
      expect(loaded.isTypeEnabled('vrchat', 'usr_a', kind)).toBe(true)
    }
    expect(loaded.bypassesDoNotDisturb('vrchat', 'usr_a')).toBe(false)

    expect(loaded.set(VRC, ['usr_a'], 'offline', false)).toEqual({ ok: true })
    expect(loaded.set(VRC, ['usr_a'], 'online', false)).toEqual({ ok: true })
    expect(loaded.set(VRC, ['usr_b'], 'bypass', true)).toEqual({ ok: true })

    for (const now of [loaded, load()]) {
      expect(now.isTypeEnabled('vrchat', 'usr_a', 'offline')).toBe(false)
      expect(now.isTypeEnabled('vrchat', 'usr_a', 'in-game')).toBe(true)
      expect(now.isTypeEnabled('vrchat', 'usr_b', 'offline')).toBe(true)
      expect(now.bypassesDoNotDisturb('vrchat', 'usr_b')).toBe(true)
      expect(now.list(VRC)).toEqual({
        picked: ['usr_a'],
        bypass: ['usr_b'],
        off: { usr_a: ['offline', 'online'] }
      })
    }

    loaded.set(VRC, ['usr_a'], 'offline', true)
    loaded.set(VRC, ['usr_a'], 'online', true)
    loaded.set(VRC, ['usr_b'], 'bypass', false)
    expect(loaded.list(VRC)).toEqual({ picked: ['usr_a'], bypass: [], off: {} })
  })
})
