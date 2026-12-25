import { beforeEach, describe, expect, it } from 'vitest'
import { AccountSession } from './accountSession'
import { SOCIAL_LIST_MAX, SocialStore } from './socialStore'
import { FriendAlertPicks } from './friendAlertPicks'
import { MemoryJson } from './__testutils__/memoryJson'

describe('FriendAlertPicks', () => {
  let accountSession: AccountSession
  let storage: MemoryJson
  let socialStore: SocialStore
  let picks: FriendAlertPicks

  beforeEach(() => {
    accountSession = new AccountSession()
    storage = new MemoryJson()
    socialStore = new SocialStore(accountSession, storage)
    picks = new FriendAlertPicks(accountSession, socialStore)
  })

  it('has no picks and no revision while signed out, and refuses a write', () => {
    expect(picks.list('vrchat')).toEqual({ friendIds: [], bypassFriendIds: [], optOuts: {} })
    expect(picks.isPicked('vrchat', 'usr_a')).toBe(false)
    expect(picks.set('vrchat', ['usr_a'], true, { platformAccountId: 'usr_me', epoch: 1 })).toEqual(
      {
        ok: false,
        reason: 'not-authenticated'
      }
    )
    expect(storage.writes).toBe(0)
  })

  it('picks and unpicks a friend for the signed-in account on each platform', () => {
    accountSession.setIdentity('vrchat', 'usr_me')
    accountSession.setIdentity('chilloutvr', 'cvr-me')
    const vrc = picks.list('vrchat').revision
    const cvr = picks.list('chilloutvr').revision

    expect(picks.set('vrchat', ['usr_a'], true, vrc)).toEqual({ ok: true })
    expect(picks.set('chilloutvr', ['cvr-a'], true, cvr)).toEqual({ ok: true })
    expect(picks.isPicked('vrchat', 'usr_a')).toBe(true)
    expect(picks.isPicked('chilloutvr', 'cvr-a')).toBe(true)
    expect(picks.isPicked('vrchat', 'cvr-a')).toBe(false)
    expect(picks.list('vrchat').friendIds).toEqual(['usr_a'])

    expect(picks.set('vrchat', ['usr_a'], false, vrc)).toEqual({ ok: true })
    expect(picks.isPicked('vrchat', 'usr_a')).toBe(false)
    expect(picks.isPicked('chilloutvr', 'cvr-a')).toBe(true)
  })

  it('keeps each account separate and survives a restart', () => {
    accountSession.setIdentity('vrchat', 'usr_me')
    picks.set('vrchat', ['usr_a'], true, picks.list('vrchat').revision)

    accountSession.setIdentity('vrchat', 'usr_other')
    expect(picks.isPicked('vrchat', 'usr_a')).toBe(false)
    expect(picks.list('vrchat')).toMatchObject({ friendIds: [], bypassFriendIds: [], optOuts: {} })

    accountSession.setIdentity('vrchat', 'usr_me')
    expect(picks.isPicked('vrchat', 'usr_a')).toBe(true)

    const restarted = new FriendAlertPicks(accountSession, new SocialStore(accountSession, storage))
    expect(restarted.isPicked('vrchat', 'usr_a')).toBe(true)
  })

  it('refuses a stale revision from an earlier account or epoch', () => {
    accountSession.setIdentity('vrchat', 'usr_me')
    const before = picks.list('vrchat').revision
    accountSession.setIdentity('vrchat', 'usr_other')

    expect(picks.set('vrchat', ['usr_a'], true, before)).toEqual({ ok: false, reason: 'stale' })
    expect(picks.set('vrchat', ['usr_a'], true, undefined)).toEqual({ ok: false, reason: 'stale' })
    expect(storage.writes).toBe(0)
  })

  it('does not rewrite the file when nothing changes', () => {
    accountSession.setIdentity('vrchat', 'usr_me')
    const revision = picks.list('vrchat').revision
    picks.set('vrchat', ['usr_a'], true, revision)
    picks.set('vrchat', ['usr_a'], true, revision)
    expect(storage.writes).toBe(1)
  })

  it('stops at the cap instead of growing the file without bound', () => {
    accountSession.setIdentity('vrchat', 'usr_me')
    const revision = picks.list('vrchat').revision
    storage.value = {
      storeFormatVersion: 1,
      accounts: {
        'vrchat:usr_me': {
          socialPrefs: {
            schemaVersion: 1,
            platform: 'vrchat',
            platformAccountId: 'usr_me',
            data: { followedFriendIds: Array.from({ length: SOCIAL_LIST_MAX }, (_, i) => `u${i}`) }
          }
        }
      }
    }
    const full = new FriendAlertPicks(accountSession, new SocialStore(accountSession, storage))
    expect(full.set('vrchat', ['usr_new'], true, revision)).toEqual({ ok: false, reason: 'full' })
    expect(full.set('vrchat', ['u0'], false, revision)).toEqual({ ok: true })
  })

  it('keeps alerts going while the file cannot be read, and changes nothing', () => {
    accountSession.setIdentity('vrchat', 'usr_me')
    storage.readError = new Error('locked')
    const locked = new FriendAlertPicks(accountSession, new SocialStore(accountSession, storage))
    expect(locked.isTypeEnabled('vrchat', 'usr_a', 'online')).toBe(true)
    expect(locked.isPicked('vrchat', 'usr_a')).toBe(false)
    expect(locked.bypassesDoNotDisturb('vrchat', 'usr_a')).toBe(false)
    expect(() => locked.list('vrchat')).toThrow('locked')
    const revision = accountSession.resolve('vrchat')!
    expect(locked.set('vrchat', ['usr_a'], true, revision)).toEqual({
      ok: false,
      reason: 'invalid'
    })
    expect(storage.writes).toBe(0)
  })

  it('keeps an older file alerting every type, and remembers a type and a bypass', () => {
    accountSession.setIdentity('vrchat', 'usr_me')
    storage.value = {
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
    const loaded = new FriendAlertPicks(accountSession, new SocialStore(accountSession, storage))
    expect(loaded.isTypeEnabled('vrchat', 'usr_a', 'online')).toBe(true)
    expect(loaded.isTypeEnabled('vrchat', 'usr_a', 'in-game')).toBe(true)
    expect(loaded.isTypeEnabled('vrchat', 'usr_a', 'offline')).toBe(true)
    expect(loaded.bypassesDoNotDisturb('vrchat', 'usr_a')).toBe(false)
    expect(loaded.isPicked('vrchat', 'usr_a')).toBe(true)

    const revision = loaded.list('vrchat').revision
    expect(
      loaded.setFriendAlert(
        'vrchat',
        ['usr_a'],
        { kind: 'type', type: 'offline', enabled: false },
        revision
      )
    ).toEqual({ ok: true })
    expect(
      loaded.setFriendAlert('vrchat', ['usr_b'], { kind: 'bypass', enabled: true }, revision)
    ).toEqual({ ok: true })
    expect(loaded.isTypeEnabled('vrchat', 'usr_a', 'offline')).toBe(false)
    expect(loaded.isTypeEnabled('vrchat', 'usr_a', 'online')).toBe(true)
    expect(loaded.bypassesDoNotDisturb('vrchat', 'usr_b')).toBe(true)
    expect(loaded.isPicked('vrchat', 'usr_a')).toBe(true)

    const restarted = new FriendAlertPicks(accountSession, new SocialStore(accountSession, storage))
    expect(restarted.isTypeEnabled('vrchat', 'usr_a', 'offline')).toBe(false)
    expect(restarted.bypassesDoNotDisturb('vrchat', 'usr_b')).toBe(true)
    expect(restarted.list('vrchat').friendIds).toEqual(['usr_a'])
  })

  it('writes several picks in one save', () => {
    accountSession.setIdentity('chilloutvr', 'cvr-me')
    const revision = picks.list('chilloutvr').revision
    expect(picks.set('chilloutvr', ['a', 'b', 'c'], true, revision)).toEqual({ ok: true })
    expect(picks.set('chilloutvr', ['a', 'c'], false, revision)).toEqual({ ok: true })
    expect(picks.list('chilloutvr').friendIds).toEqual(['b'])
    expect(storage.writes).toBe(2)
  })
})
