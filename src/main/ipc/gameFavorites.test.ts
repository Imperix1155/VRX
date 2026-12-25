import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountSession } from '../services/accountSession'
import type { GameFavoritesService } from '../services/gameFavorites'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import type { FavoriteWorldsExplore } from './favorites'
import { registerGameFavoritesHandlers } from './gameFavorites'

const ME = { platform: 'vrchat', accountId: 'usr_me' } as const
const evidence = {
  platform: 'vrchat' as const,
  worldId: 'wrld_a',
  name: 'A',
  thumbnailUrl: null,
  activity: { state: 'unknown' as const, value: null, source: 'unknown' as const },
  visibleRoomCount: { state: 'unknown' as const, value: null, source: 'unknown' as const },
  popularity: null,
  sourceOrder: 0
}

describe('game favorites handlers', () => {
  const service = {
    get: vi.fn(async () => ({
      state: 'ready',
      view: {
        oneGroupPerItem: true,
        groups: { friend: [], world: [] },
        friends: {},
        worlds: { wrld_a: ['world:worlds1'] },
        worldEvidence: [evidence]
      }
    })),
    set: vi.fn(async () => ({ ok: true, groups: [] }))
  }
  const explore = {
    adoptWorlds: vi.fn((_platform: string, items: readonly { worldId: string }[]) =>
      items.map((item) => ({ ...item, worldRef: `ref-${item.worldId}` }))
    ),
    worldEvidence: vi.fn((_platform: string, ref: string) => (ref === 'ref-a' ? evidence : null))
  }

  const accountSession = new AccountSession()

  beforeEach(() => {
    vi.clearAllMocks()
    accountSession.setAccount('vrchat', 'usr_me')
    registerGameFavoritesHandlers(
      service as unknown as GameFavoritesService,
      explore as unknown as FavoriteWorldsExplore,
      accountSession
    )
  })

  it('hands favorite worlds out as Explore references, never raw ids alone', async () => {
    const result = await ask('get-game-favorites', { ...ME, refresh: true })
    expect(service.get).toHaveBeenCalledWith('vrchat', true)
    expect(result).toMatchObject({
      state: 'ready',
      favorites: { worlds: { wrld_a: ['world:worlds1'] }, worldList: [{ worldRef: 'ref-wrld_a' }] }
    })
    expect(result).not.toHaveProperty('view')
  })

  it('names a world by its reference and refuses an expired one', async () => {
    const add = { ...ME, kind: 'world', groupKey: 'world:worlds1', on: true }
    await ask('set-game-favorite', { ...add, worldRef: 'ref-a' })
    expect(service.set).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'world', id: 'wrld_a', world: evidence })
    )
    expect(await ask('set-game-favorite', { ...add, worldRef: 'ref-gone' })).toEqual({
      ok: false,
      reason: 'stale'
    })
  })

  it('answers only for the account that is signed in', async () => {
    accountSession.setAccount('vrchat', 'usr_other')
    expect(await ask('get-game-favorites', ME)).toEqual({
      state: 'not-authenticated'
    })
    const change = { ...ME, kind: 'friend', friendId: 'usr_a', groupKey: 'x', on: true }
    expect(await ask('set-game-favorite', change)).toEqual({
      ok: false,
      reason: 'stale'
    })
    expect(service.get).not.toHaveBeenCalled()
    expect(service.set).not.toHaveBeenCalled()
  })

  it('refuses a malformed request without writing', async () => {
    const friend = { ...ME, kind: 'friend', friendId: 'u', groupKey: 'x', on: true }
    for (const bad of [
      { ...ME, kind: 'world', worldId: 'wrld_a', groupKey: 'x', on: true },
      { ...friend, platform: 'steam' },
      { ...friend, accountId: undefined },
      { ...friend, groupKey: '' },
      { ...friend, extra: 1 }
    ]) {
      await expectRefused('set-game-favorite', bad)
    }
    expect(service.set).not.toHaveBeenCalled()
  })
})
