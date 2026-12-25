import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { Favorites } from '../services/favorites'
import type { FavoriteWorldsExplore } from './favorites'

const handlers = new Map<string, (event: unknown, req: unknown) => unknown>()

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (event: unknown, req: unknown) => unknown) => {
      handlers.set(channel, fn)
    })
  }
}))

const trusted = vi.hoisted(() => ({ value: true }))
vi.mock('./security', () => ({ isTrustedIpcSender: vi.fn(() => trusted.value) }))

import { registerFavoritesHandlers } from './favorites'

const event = { senderFrame: {} } as unknown as IpcMainInvokeEvent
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
    handlers.clear()
    trusted.value = true
    for (const fn of [...Object.values(favorites), ...Object.values(explore)]) fn.mockClear()
    registerFavoritesHandlers(
      favorites as unknown as Favorites,
      explore as unknown as FavoriteWorldsExplore
    )
  })

  it('rejects an untrusted sender before reading or writing', () => {
    trusted.value = false
    for (const channel of [
      'get-favorite-friends',
      'set-favorite-friend',
      'get-favorite-worlds',
      'set-favorite-world'
    ]) {
      expect(() => handlers.get(channel)!(event, ME)).toThrow('Untrusted IPC sender')
    }
    expect(favorites.listFriends).not.toHaveBeenCalled()
    expect(favorites.addWorld).not.toHaveBeenCalled()
  })

  it('rejects unknown platforms and malformed writes', () => {
    const elsewhere = { ...ME, platform: 'steam' }
    expect(() => handlers.get('get-favorite-friends')!(event, elsewhere)).toThrow('Invalid')
    expect(() => handlers.get('get-favorite-friends')!(event, { platform: 'vrchat' })).toThrow(
      'Invalid'
    )
    expect(() => handlers.get('get-favorite-worlds')!(event, null)).toThrow('Invalid')
    expect(handlers.get('set-favorite-friend')!(event, ME)).toEqual({
      ok: false,
      reason: 'invalid'
    })
    // A star names a reference, never a picture address.
    expect(
      handlers.get('set-favorite-world')!(event, {
        ...ME,
        on: true,
        worldRef: 'ref-a',
        thumbnailUrl: 'https://evil.example/x.png'
      })
    ).toEqual({ ok: false, reason: 'invalid' })
    expect(favorites.setFriends).not.toHaveBeenCalled()
    expect(favorites.addWorld).not.toHaveBeenCalled()
  })

  it('passes friend stars through', () => {
    expect(handlers.get('get-favorite-friends')!(event, ME)).toEqual(['usr_a'])
    expect(favorites.listFriends).toHaveBeenCalledWith(ME)
    handlers.get('set-favorite-friend')!(event, { ...ME, friendIds: ['usr_a'], on: true })
    expect(favorites.setFriends).toHaveBeenCalledWith(expect.objectContaining(ME), ['usr_a'], true)
  })

  it('lists favorite worlds as Explore worlds with unknown counts', () => {
    expect(handlers.get('get-favorite-worlds')!(event, ME)).toMatchObject([
      { worldId: 'wrld_a', worldRef: 'ref-wrld_a', activity: { state: 'unknown' } }
    ])
    favorites.listWorlds.mockReturnValueOnce(null)
    expect(handlers.get('get-favorite-worlds')!(event, ME)).toBeNull()
  })

  it('stars a world from main’s own record and unstars by id', () => {
    const star = { ...ME, on: true }
    expect(handlers.get('set-favorite-world')!(event, { ...star, worldRef: 'ref-a' })).toEqual({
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
    expect(handlers.get('set-favorite-world')!(event, { ...star, worldRef: 'expired' })).toEqual({
      ok: false,
      reason: 'stale'
    })
    handlers.get('set-favorite-world')!(event, { ...ME, on: false, worldId: 'wrld_a' })
    expect(favorites.removeWorld).toHaveBeenCalledWith(expect.objectContaining(ME), 'wrld_a')
  })
})
