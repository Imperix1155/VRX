import { beforeEach, describe, expect, it } from 'vitest'
import type { AccountSaveResult } from '@shared/types'
import { AccountSession } from './accountSession'
import { SOCIAL_LIST_MAX, SocialStore } from './socialStore'
import { MemoryJson } from './__testutils__/memoryJson'

const ME = { platform: 'vrchat', accountId: 'usr_a' } as const

describe('SocialStore', () => {
  let session: AccountSession
  let storage: MemoryJson
  let store: SocialStore

  beforeEach(() => {
    session = new AccountSession()
    storage = new MemoryJson()
    store = new SocialStore(session, storage)
    session.setAccount('vrchat', 'usr_a')
  })

  it('keeps each list under its platform account, and the others beside it', () => {
    expect(store.read(ME, 'favorites')).toEqual({})
    expect(store.update(ME, 'favorites', (saved) => ({ ...saved, friend_a: true }))).toEqual({
      ok: true
    })
    expect(store.update(ME, 'notes', () => ({ friend_a: 'Plays drums' }))).toEqual({ ok: true })

    expect(store.read(ME, 'favorites')).toEqual({ friend_a: true })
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
    expect(new SocialStore(session, storage).read(ME, 'notes')).toEqual({
      friend_a: 'Plays drums'
    })

    // The same id on the other platform is another account.
    session.setAccount('chilloutvr', 'usr_a')
    expect(store.read({ ...ME, platform: 'chilloutvr' }, 'favorites')).toEqual({})
  })

  it('answers only for the account that is signed in', () => {
    const star = (): AccountSaveResult => store.update(ME, 'favorites', () => ({ a: true }))
    session.setAccount('vrchat', null)
    expect(store.read(ME, 'favorites')).toBeNull()
    expect(star()).toEqual({ ok: false, reason: 'stale' })
    session.setAccount('vrchat', 'usr_b')
    expect(store.read(ME, 'favorites')).toBeNull()
    expect(star()).toEqual({ ok: false, reason: 'stale' })
    expect(storage.writes).toBe(0)

    // Back on the same account, a late change is still that account's own.
    session.setAccount('vrchat', 'usr_a')
    expect(star()).toEqual({ ok: true })
  })

  it('does not write what is already saved', () => {
    store.update(ME, 'favorites', () => ({}))
    expect(storage.writes).toBe(0)
    store.update(ME, 'favorites', () => ({ a: true, b: true }))
    expect(store.update(ME, 'favorites', () => ({ b: true, a: true }))).toEqual({ ok: true })
    expect(storage.writes).toBe(1)
  })

  it('says when a list is full, and saves nothing that breaks its schema', () => {
    const tooMany = Array.from({ length: SOCIAL_LIST_MAX + 1 }, (_, index) => `friend_${index}`)
    const notes = Object.fromEntries(tooMany.map((id) => [id, 'note']))
    expect(store.update(ME, 'notes', () => notes)).toEqual({ ok: false, reason: 'full' })
    expect(store.update(ME, 'socialPrefs', () => ({ followedFriendIds: tooMany }))).toEqual({
      ok: false,
      reason: 'full'
    })
    expect(store.update(ME, 'perFriendOptOuts', () => ({ a: ['unknown' as never] }))).toEqual({
      ok: false,
      reason: 'invalid'
    })
    expect(store.update(ME, 'favorites', () => ({ 'a b': true }))).toEqual({
      ok: false,
      reason: 'invalid'
    })
    expect(storage.writes).toBe(0)
  })

  it('keeps the old list when a save fails', () => {
    store.update(ME, 'notes', () => ({ friend_a: 'saved' }))
    storage.writeError = new Error('disk full')
    expect(store.update(ME, 'notes', () => ({ friend_a: 'lost' }))).toEqual({
      ok: false,
      reason: 'invalid'
    })
    expect(store.read(ME, 'notes')).toEqual({ friend_a: 'saved' })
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
    expect(store.read(ME, 'favorites')).toEqual({})
    expect(store.read(ME, 'notes')).toEqual({ friend_a: 'kept' })
    session.setAccount('vrchat', 'usr_b')
    expect(store.read({ ...ME, accountId: 'usr_b' }, 'notes')).toEqual({})
    expect(storage.aside).toEqual([])
  })

  it('throws instead of showing nothing while the file cannot be read, and changes nothing', () => {
    storage.value = { storeFormatVersion: 999, accounts: {} }
    store = new SocialStore(session, storage)
    expect(() => store.read(ME, 'notes')).toThrow('newer version')
    expect(store.update(ME, 'notes', () => ({ friend_a: 'new' }))).toEqual({
      ok: false,
      reason: 'invalid'
    })
    expect(storage.writes).toBe(0)
  })
})
