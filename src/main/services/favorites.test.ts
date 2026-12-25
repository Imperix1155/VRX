import { beforeEach, describe, expect, it } from 'vitest'
import { FAVORITE_WORLDS_MAX } from '@shared/favorites'
import { AccountSession } from './accountSession'
import { SocialStore } from './socialStore'
import { Favorites } from './favorites'
import { MemoryJson } from './__testutils__/memoryJson'

const VRC = { platform: 'vrchat', accountId: 'usr_me' } as const
const CVR = { platform: 'chilloutvr', accountId: 'cvr-me' } as const
const OTHER = { platform: 'vrchat', accountId: 'usr_other' } as const

const world = (
  n: number,
  name = `World ${n}`
): { worldId: string; name: string; thumbnailUrl: string } => ({
  worldId: `wrld_${String(n).padStart(4, '0')}`,
  name,
  thumbnailUrl: `https://files.example/${n}.png`
})

describe('Favorites', () => {
  let accountSession: AccountSession
  let storage: MemoryJson
  let now: number
  let favorites: Favorites

  beforeEach(() => {
    accountSession = new AccountSession()
    accountSession.setAccount('vrchat', 'usr_me')
    storage = new MemoryJson()
    now = 1_000
    favorites = new Favorites(new SocialStore(accountSession, storage), () => now)
  })

  const starredWorlds = (): string[] | undefined =>
    favorites.listWorlds(VRC)?.map(({ worldId }) => worldId)

  it('knows and changes nothing for an account that is not signed in', () => {
    accountSession.setAccount('vrchat', 'usr_other')
    expect(favorites.listFriends(VRC)).toBeNull()
    expect(favorites.listWorlds(VRC)).toBeNull()
    const refused = { ok: false, reason: 'stale' }
    expect(favorites.setFriends(VRC, ['usr_a'], true)).toEqual(refused)
    expect(favorites.addWorld(VRC, world(1))).toEqual(refused)
    expect(favorites.removeWorld(VRC, 'wrld_0001')).toEqual(refused)
    expect(storage.writes).toBe(0)
  })

  it('stars and unstars friends per account and platform', () => {
    accountSession.setAccount('chilloutvr', 'cvr-me')
    expect(favorites.setFriends(VRC, ['usr_a', 'usr_b'], true)).toEqual({ ok: true })
    expect(favorites.setFriends(CVR, ['cvr-a'], true)).toEqual({ ok: true })
    expect(favorites.listFriends(VRC)).toEqual(['usr_a', 'usr_b'])
    expect(favorites.listFriends(CVR)).toEqual(['cvr-a'])

    expect(favorites.setFriends(VRC, ['usr_a'], false)).toEqual({ ok: true })
    expect(favorites.listFriends(VRC)).toEqual(['usr_b'])

    // A fresh service reads what was saved.
    const reread = new Favorites(new SocialStore(accountSession, storage))
    expect(reread.listFriends(VRC)).toEqual(['usr_b'])

    // Another account on the same platform starts empty.
    accountSession.setAccount('vrchat', 'usr_other')
    expect(favorites.listFriends(OTHER)).toEqual([])
  })

  it('does not rewrite the file for an unchanged star', () => {
    favorites.setFriends(VRC, ['usr_a'], true)
    const writes = storage.writes
    expect(favorites.setFriends(VRC, ['usr_a'], true)).toEqual({ ok: true })
    expect(favorites.setFriends(VRC, ['usr_z'], false)).toEqual({ ok: true })
    expect(storage.writes).toBe(writes)
  })

  it('keeps favorite worlds newest first with the name and picture main had', () => {
    expect(favorites.addWorld(VRC, world(1))).toEqual({ ok: true })
    now = 2_000
    expect(favorites.addWorld(VRC, world(2, 'N'.repeat(400)))).toEqual({ ok: true })
    const listed = favorites.listWorlds(VRC)!
    expect(starredWorlds()).toEqual(['wrld_0002', 'wrld_0001'])
    expect(listed[0]!.name).toHaveLength(256)
    expect(listed[1]).toEqual({
      worldId: 'wrld_0001',
      name: 'World 1',
      thumbnailUrl: 'https://files.example/1.png',
      addedAt: 1_000
    })

    // Starring again keeps the first time; unstarring removes it.
    now = 3_000
    expect(favorites.addWorld(VRC, world(1))).toEqual({ ok: true })
    expect(favorites.listWorlds(VRC)![1]!.addedAt).toBe(1_000)
    expect(favorites.removeWorld(VRC, 'wrld_0001')).toEqual({ ok: true })
    expect(starredWorlds()).toEqual(['wrld_0002'])
    expect(favorites.removeWorld(VRC, 'wrld_9999')).toEqual({ ok: true })
    // Worlds are per platform account.
    accountSession.setAccount('chilloutvr', 'cvr-me')
    expect(favorites.listWorlds(CVR)).toEqual([])
  })

  it('stops at the world cap', () => {
    for (let n = 0; n < FAVORITE_WORLDS_MAX; n += 1) {
      expect(favorites.addWorld(VRC, world(n))).toEqual({ ok: true })
    }
    expect(favorites.addWorld(VRC, world(FAVORITE_WORLDS_MAX))).toEqual({
      ok: false,
      reason: 'full'
    })
    // An already starred world is still fine.
    expect(favorites.addWorld(VRC, world(0))).toEqual({ ok: true })
  })
})
