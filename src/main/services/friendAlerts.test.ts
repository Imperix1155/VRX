import { describe, expect, it, vi } from 'vitest'
import { FriendAlerts, type FriendAlert } from './friendAlerts'
import type { FriendMove, FriendNews } from './friendMoves'

const place = { worldId: 'wrld_a', instanceId: '100', worldName: 'World A' }

const move = (facts: Partial<FriendMove> = {}): FriendMove => ({
  platform: 'vrchat',
  platformUserId: 'usr_a',
  displayName: 'Ada',
  kinds: ['online'],
  place: null,
  ...facts
})

const party: FriendNews['hot'][number] = {
  platform: 'vrchat',
  instanceId: '100',
  friendCount: 3,
  worldName: 'World A'
}

function setup(isShown: (alert: FriendAlert) => boolean = () => true): {
  tell: (news: Partial<FriendNews>) => void
  /** The alerts that were shown. */
  shown: FriendAlert[]
  kinds: () => FriendAlert['type'][]
  setNow: (ms: number) => void
} {
  let now = 0
  const shown: FriendAlert[] = []
  const alerts = new FriendAlerts({
    notify: (alert) => {
      if (isShown(alert)) shown.push(alert)
      return isShown(alert)
    },
    clock: () => now
  })
  return {
    tell: (news) =>
      alerts.consume(
        { type: 'roster-changed', platform: 'vrchat' },
        { moves: [], hot: [], ...news }
      ),
    shown,
    kinds: () => shown.map((alert) => alert.type),
    setNow: (ms) => {
      now = ms
    }
  }
}

describe('FriendAlerts', () => {
  it('says what a friend did, and which instance is hot', () => {
    const { tell, shown } = setup()
    tell({ moves: [move()] })
    tell({ moves: [move({ kinds: ['offline'] })] })
    tell({ hot: [party] })
    const friend = { platform: 'vrchat', platformUserId: 'usr_a', displayName: 'Ada' }
    expect(shown).toEqual([
      { type: 'online', ...friend, worldName: null },
      { type: 'offline', ...friend, worldName: null },
      { type: 'hot-instance', ...party }
    ])
  })

  it('shows one alert when a friend comes online straight into a world', () => {
    const { tell, shown } = setup()
    tell({ moves: [move({ kinds: ['online', 'in-game'], place })] })
    expect(shown).toMatchObject([{ type: 'in-game', worldName: 'World A' }])
  })

  it('says "came online" for that arrival when "joined" is not shown', () => {
    const { tell, kinds } = setup((alert) => alert.type !== 'in-game')
    tell({ moves: [move({ kinds: ['online', 'in-game'], place })] })
    expect(kinds()).toEqual(['online'])
  })

  it('says "came online" for that arrival when "joined" is at its limit', () => {
    const { tell, kinds } = setup()
    tell({ moves: Array(4).fill(move({ kinds: ['online', 'in-game'], place })) })
    expect(kinds()).toEqual(['in-game', 'in-game', 'in-game', 'online'])
  })

  it('shows three of a kind in ten seconds, for each platform', () => {
    const { tell, kinds, setNow } = setup()
    const burst = (platform: FriendMove['platform'], kind: 'online' | 'offline'): void =>
      tell({ moves: Array(5).fill(move({ platform, kinds: [kind] })) })
    burst('vrchat', 'online')
    expect(kinds()).toHaveLength(3)
    burst('vrchat', 'offline')
    expect(kinds()).toHaveLength(6)
    burst('chilloutvr', 'online')
    expect(kinds()).toHaveLength(9)
    tell({ hot: Array(5).fill(party) })
    expect(kinds()).toHaveLength(12)

    setNow(9_999)
    burst('vrchat', 'online')
    expect(kinds()).toHaveLength(12)
    setNow(10_000)
    burst('vrchat', 'online')
    expect(kinds()).toHaveLength(15)
  })

  it('takes nothing from the limit for an alert that was not shown', () => {
    const isShown = vi.fn(() => false)
    const { tell, kinds } = setup(isShown)
    tell({ moves: Array(5).fill(move()) })
    isShown.mockReturnValue(true)
    tell({ moves: [move(), move(), move()] })
    expect(kinds()).toHaveLength(3)
  })
})
