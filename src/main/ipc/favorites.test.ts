import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Favorites } from '../services/favorites'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerFavoritesHandlers, type FavoriteWorldsExplore } from './favorites'

const ME = { platform: 'vrchat', accountId: 'usr_me' } as const
const evidence = {
  platform: 'vrchat' as const,
  worldId: 'wrld_a',
  name: 'A',
  thumbnailUrl: 'https://files.example/a.png',
  activity: { state: 'complete' as const, value: 4, source: 'vrc-world-occupants' as const },
  visibleRoomCount: { state: 'unknown' as const, value: null, source: 'unknown' as const },
  popularity: 1,
  sourceOrder: 0
}

describe('favorites handlers', () => {
  const favorites = {
    listFriends: vi.fn(() => ['usr_a']),
    setFriends: vi.fn(() => ({ ok: true })),
    listWorlds: vi.fn((): object[] | null => [
      { worldId: 'wrld_a', name: 'A', thumbnailUrl: null, addedAt: 5 }
    ]),
    addWorld: vi.fn(() => ({ ok: true })),
    removeWorld: vi.fn(() => ({ ok: true }))
  }
  const explore = {
    adoptWorlds: vi.fn((_platform: string, items: readonly { worldId: string }[]) =>
      items.map((item) => ({ ...item, worldRef: `ref-${item.worldId}` }))
    ),
    worldEvidence: vi.fn((_platform: string, ref: string) => (ref === 'ref-a' ? evidence : null))
  }

  beforeEach(() => {
    vi.clearAllMocks()
    registerFavoritesHandlers(
      favorites as unknown as Favorites,
      explore as unknown as FavoriteWorldsExplore
    )
  })

  it('rejects unknown platforms and malformed writes', async () => {
    await expectRefused('get-favorite-friends', { ...ME, platform: 'steam' })
    await expectRefused('get-favorite-friends', { platform: 'vrchat' })
    await expectRefused('get-favorite-worlds', null)
    await expectRefused('set-favorite-friend', ME)
    // A star names a reference, never a picture address.
    const star = { ...ME, on: true, worldRef: 'ref-a' }
    await expectRefused('set-favorite-world', { ...star, thumbnailUrl: 'https://evil.example/x' })
    expect(favorites.setFriends).not.toHaveBeenCalled()
    expect(favorites.addWorld).not.toHaveBeenCalled()
  })

  it('passes friend stars through', async () => {
    expect(await ask('get-favorite-friends', ME)).toEqual(['usr_a'])
    expect(favorites.listFriends).toHaveBeenCalledWith(ME)
    await ask('set-favorite-friend', { ...ME, friendIds: ['usr_a'], on: true })
    expect(favorites.setFriends).toHaveBeenCalledWith(expect.objectContaining(ME), ['usr_a'], true)
  })

  it('lists favorite worlds as Explore worlds with unknown counts', async () => {
    expect(await ask('get-favorite-worlds', ME)).toMatchObject([
      { worldId: 'wrld_a', worldRef: 'ref-wrld_a', activity: { state: 'unknown' } }
    ])
    favorites.listWorlds.mockReturnValueOnce(null)
    expect(await ask('get-favorite-worlds', ME)).toBeNull()
  })

  it('stars a world from main’s own record and unstars by id', async () => {
    const star = { ...ME, on: true }
    expect(await ask('set-favorite-world', { ...star, worldRef: 'ref-a' })).toEqual({
      ok: true
    })
    expect(favorites.addWorld).toHaveBeenCalledWith(
      expect.objectContaining(ME),
      expect.objectContaining({
        worldId: 'wrld_a',
        name: 'A',
        thumbnailUrl: 'https://files.example/a.png'
      })
    )
    expect(await ask('set-favorite-world', { ...star, worldRef: 'expired' })).toEqual({
      ok: false,
      reason: 'stale'
    })
    await ask('set-favorite-world', { ...ME, on: false, worldId: 'wrld_a' })
    expect(favorites.removeWorld).toHaveBeenCalledWith(expect.objectContaining(ME), 'wrld_a')
  })
})
