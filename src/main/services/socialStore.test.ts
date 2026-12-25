import { beforeEach, describe, expect, it } from 'vitest'
import type { AccountRevision } from '@shared/types'
import { AccountSession } from './accountSession'
import { SOCIAL_LIST_MAX, SocialStore } from './socialStore'
import { MemoryJson } from './__testutils__/memoryJson'

describe('SocialStore', () => {
  let session: AccountSession
  let storage: MemoryJson
  let store: SocialStore

  beforeEach(() => {
    session = new AccountSession()
    storage = new MemoryJson()
    store = new SocialStore(session, storage)
    session.setIdentity('vrchat', 'usr_a')
  })

  const revision = (): AccountRevision => session.resolve('vrchat')!

  it('keeps each list under its platform account, and the others beside it', () => {
    expect(store.read('vrchat', 'usr_a', 'favorites')).toEqual({})
    expect(
      store.update('vrchat', revision(), 'favorites', (saved) => ({ ...saved, friend_a: true }))
    ).toEqual({ ok: true })
    expect(
      store.update('vrchat', revision(), 'notes', () => ({ friend_a: 'Plays drums' }))
    ).toEqual({ ok: true })

    expect(store.read('vrchat', 'usr_a', 'favorites')).toEqual({ friend_a: true })
    expect(store.read('vrchat', 'usr_b', 'favorites')).toEqual({})
    expect(store.read('chilloutvr', 'usr_a', 'favorites')).toEqual({})
    const saved = { schemaVersion: 1, platform: 'vrchat', platformAccountId: 'usr_a' }
    expect(storage.value).toEqual({
      storeFormatVersion: 1,
      accounts: {
        'vrchat:usr_a': {
          favorites: { ...saved, data: { friend_a: true } },
          notes: { ...saved, data: { friend_a: 'Plays drums' } }
        }
      }
    })
    expect(new SocialStore(session, storage).read('vrchat', 'usr_a', 'notes')).toEqual({
      friend_a: 'Plays drums'
    })
  })

  it('refuses a change for another account, an earlier sign-in or no account', () => {
    const before = revision()
    const star = (): unknown => store.update('vrchat', before, 'favorites', () => ({ a: true }))
    session.setIdentity('vrchat', null)
    expect(star()).toEqual({ ok: false, reason: 'not-authenticated' })
    session.setIdentity('vrchat', 'usr_a')
    expect(star()).toEqual({ ok: false, reason: 'stale' })
    session.setIdentity('vrchat', 'usr_b')
    expect(star()).toEqual({ ok: false, reason: 'stale' })
    expect(store.update('vrchat', undefined, 'favorites', () => ({ a: true }))).toEqual({
      ok: false,
      reason: 'stale'
    })
    expect(storage.writes).toBe(0)
  })

  it('does not write what is already saved', () => {
    store.update('vrchat', revision(), 'favorites', () => ({}))
    expect(storage.writes).toBe(0)
    store.update('vrchat', revision(), 'favorites', () => ({ a: true, b: true }))
    expect(store.update('vrchat', revision(), 'favorites', () => ({ b: true, a: true }))).toEqual({
      ok: true
    })
    expect(storage.writes).toBe(1)
  })

  it.each(['account:id', 'account id', 'account\nid', '', '__proto__', 'x'.repeat(129)])(
    'refuses an unsafe account id (%j)',
    (platformAccountId) => {
      expect(() => store.read('vrchat', platformAccountId, 'favorites')).toThrow(
        'invalid platformAccountId'
      )
    }
  )

  it('says when a list is full, and saves nothing that breaks its schema', () => {
    const tooMany = Array.from({ length: SOCIAL_LIST_MAX + 1 }, (_, index) => `friend_${index}`)
    const notes = Object.fromEntries(tooMany.map((id) => [id, 'note']))
    expect(store.update('vrchat', revision(), 'notes', () => notes)).toEqual({
      ok: false,
      reason: 'full'
    })
    expect(
      store.update('vrchat', revision(), 'socialPrefs', () => ({ followedFriendIds: tooMany }))
    ).toEqual({ ok: false, reason: 'full' })
    expect(
      store.update('vrchat', revision(), 'perFriendOptOuts', () => ({ a: ['unknown' as never] }))
    ).toEqual({ ok: false, reason: 'invalid' })
    expect(store.update('vrchat', revision(), 'favorites', () => ({ 'a b': true }))).toEqual({
      ok: false,
      reason: 'invalid'
    })
    expect(storage.writes).toBe(0)
  })

  it('keeps the old list when a save fails', () => {
    store.update('vrchat', revision(), 'notes', () => ({ friend_a: 'saved' }))
    storage.writeError = new Error('disk full')
    expect(store.update('vrchat', revision(), 'notes', () => ({ friend_a: 'lost' }))).toEqual({
      ok: false,
      reason: 'invalid'
    })
    expect(store.read('vrchat', 'usr_a', 'notes')).toEqual({ friend_a: 'saved' })
  })

  it('reads a bad list as nothing saved, and the lists beside it as usual', () => {
    storage.value = {
      storeFormatVersion: 1,
      accounts: {
        'vrchat:usr_a': {
          favorites: { schemaVersion: 1, data: { friend_a: false } },
          notes: { schemaVersion: 1, data: { friend_a: 'kept' } }
        },
        'vrchat:usr_b': 'damaged'
      }
    }
    store = new SocialStore(session, storage)
    expect(store.read('vrchat', 'usr_a', 'favorites')).toEqual({})
    expect(store.read('vrchat', 'usr_a', 'notes')).toEqual({ friend_a: 'kept' })
    expect(store.read('vrchat', 'usr_b', 'notes')).toEqual({})
    expect(storage.aside).toEqual([])
  })

  it('throws instead of showing nothing while the file cannot be read, and changes nothing', () => {
    storage.value = { storeFormatVersion: 999, accounts: {} }
    store = new SocialStore(session, storage)
    expect(() => store.read('vrchat', 'usr_a', 'notes')).toThrow('newer version')
    expect(store.update('vrchat', revision(), 'notes', () => ({ friend_a: 'new' }))).toEqual({
      ok: false,
      reason: 'invalid'
    })
    expect(storage.writes).toBe(0)
  })
})
