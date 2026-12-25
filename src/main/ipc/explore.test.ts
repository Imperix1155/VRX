import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExploreService } from '../services/exploreService'
import type { HomeWorldService } from '../services/homeWorldService'
import type { WorldRatingService } from '../services/worldRatingService'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import {
  registerExploreHandlers,
  registerHomeWorldHandler,
  registerWorldRatingHandlers
} from './explore'

const service = {
  setActive: vi.fn(),
  getSnapshot: vi.fn(),
  getWorld: vi.fn(),
  cancelWorld: vi.fn(),
  getImage: vi.fn(),
  joinRoom: vi.fn()
}
const homeWorld = { setHomeWorld: vi.fn() }
const ratings = { getWorldRating: vi.fn(), setWorldRating: vi.fn() }
const methods = [service, homeWorld, ratings].flatMap((each) => Object.values(each))
const world = { platform: 'vrchat', worldRef: 'world-ref' }

beforeEach(() => {
  vi.clearAllMocks()
  registerExploreHandlers(service as unknown as ExploreService)
  registerHomeWorldHandler(homeWorld as unknown as HomeWorldService)
  registerWorldRatingHandlers(ratings as unknown as WorldRatingService)
})

describe('Explore over IPC', () => {
  it.each([
    ['get-explore', { platform: 'vrchat', reason: 'snapshot' }, service.getSnapshot, ['snapshot']],
    ['get-explore-world', { ...world, reason: 'open' }, service.getWorld, ['world-ref', 'open']],
    ['cancel-explore-world', world, service.cancelWorld, ['world-ref']],
    ['get-explore-image', world, service.getImage, ['world-ref']],
    [
      'join-explore-room',
      { platform: 'vrchat', selectionRef: 'room-ref', mode: 'vr' },
      service.joinRoom,
      ['room-ref', 'vr']
    ],
    ['set-home-world', world, homeWorld.setHomeWorld, ['world-ref']],
    ['get-world-rating', world, ratings.getWorldRating, ['world-ref']],
    [
      'set-world-rating',
      { ...world, value: 'like' },
      ratings.setWorldRating,
      ['world-ref', 'like']
    ],
    ['set-world-rating', { ...world, value: null }, ratings.setWorldRating, ['world-ref', null]]
  ] as const)('%s passes on what was asked', async (channel, request, method, parts) => {
    method.mockReturnValue('answer')
    expect(await ask(channel, request)).toBe('answer')
    expect(method).toHaveBeenCalledExactlyOnceWith('vrchat', ...parts)
  })

  it('hears which platforms are shown', async () => {
    await ask('set-explore-active', { platforms: ['vrchat', 'vrchat'] })
    expect(service.setActive).toHaveBeenLastCalledWith(['vrchat'])
    await ask('set-explore-active', { platforms: [] })
    expect(service.setActive).toHaveBeenLastCalledWith([])
  })

  it('refuses unknown platforms, addresses, IDs of its own and unbounded references', async () => {
    await expectRefused('set-explore-active', { platforms: ['vrchat', 'vrchat', 'vrchat'] })
    await expectRefused('get-explore', { platform: 'steam', reason: 'manual' })
    await expectRefused('get-explore', { platform: 'vrchat', reason: 'retry' })
    const join = { platform: 'vrchat', selectionRef: 'room-ref', mode: 'vr' }
    await expectRefused('join-explore-room', { ...join, selectionRef: 'x'.repeat(129) })
    await expectRefused('join-explore-room', { ...join, mode: 'flat' })
    await expectRefused('join-explore-room', { ...join, worldId: 'forged' })
    await expectRefused('set-world-rating', world)
    await expectRefused('set-world-rating', { ...world, value: 'love' })
    for (const request of [
      null,
      {},
      { ...world, platform: 'steam' },
      { ...world, worldRef: '' },
      { ...world, worldRef: 'x'.repeat(129) },
      { ...world, worldId: 'wrld_x' },
      { ...world, url: 'https://example.test' }
    ]) {
      await expectRefused('get-explore-world', { ...request, reason: 'open' })
      await expectRefused('cancel-explore-world', request)
      await expectRefused('get-explore-image', request)
      await expectRefused('set-home-world', request)
      await expectRefused('get-world-rating', request)
      await expectRefused('set-world-rating', { ...request, value: 'like' })
    }
    for (const method of methods) expect(method).not.toHaveBeenCalled()
  })
})
