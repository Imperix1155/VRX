import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdapterEvent } from '@shared/types'
import type { AdapterEventSource } from './adapterWiring'

import log from './logger'
import { wireAdapterEvents } from './adapterWiring'
import { stubPlatformAdapter } from './services/adapters/__testutils__/adapterTestKit'
import { savedHistory } from './services/__testutils__/savedHistory'
import { ActivityFeed } from './services/activityFeed'
import { AppStatusService } from './services/appStatus'
import { vrcFriend } from './services/__testutils__/friends'
import { FriendAlerts, type FriendAlert } from './services/friendAlerts'
import { FriendMoves, NO_NEWS, type FriendNews } from './services/friendMoves'
import { createFriendRosterReader } from './services/friendRoster'
import { LocationAuthority } from './services/locationAuthority'
import { RosterCatchUp } from './rosterCatchUp'

vi.mock('./logger', () => ({
  default: {
    warn: vi.fn()
  }
}))

type AdapterListener = (event: AdapterEvent) => void

function fakeAdapter(): {
  adapter: AdapterEventSource
  emit: (event: AdapterEvent) => void
  unsubscribe: ReturnType<typeof vi.fn>
} {
  let listener: AdapterListener | null = null
  const unsubscribe = vi.fn(() => {
    listener = null
  })
  return {
    adapter: {
      subscribe: vi.fn((nextListener: AdapterListener) => {
        listener = nextListener
        return unsubscribe
      })
    },
    emit: (event): void => listener?.(event),
    unsubscribe
  }
}

/** Friends did nothing. */
const quiet = { consume: (): FriendNews => NO_NEWS }

/** A consumer that writes down what it heard, then throws `failure` if given. */
function listener(name: string, heard: string[], failure?: unknown): { consume: AdapterListener } {
  return {
    consume: (event): void => {
      heard.push(`${name}:${event.platform}:${event.type}`)
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- a consumer can throw anything
      if (failure !== undefined) throw failure
    }
  }
}

const offline: AdapterEvent = {
  type: 'friend-offline',
  platform: 'chilloutvr',
  platformUserId: 'friend-123'
}

beforeEach(() => {
  // log.warn is a shared module-level mock — without this, exactly-one-call
  // assertions would pass on residue from earlier tests.
  vi.clearAllMocks()
})

describe('wireAdapterEvents', () => {
  it('hands each event of every platform to the inbox, then to the others in order', () => {
    const heard: string[] = []
    const vrc = fakeAdapter()
    const cvr = fakeAdapter()
    wireAdapterEvents({
      sources: [vrc.adapter, cvr.adapter],
      inbox: listener('inbox', heard),
      friendMoves: quiet,
      consumers: { first: listener('first', heard), second: listener('second', heard) }
    })

    vrc.emit({ type: 'connection', platform: 'vrchat', health: 'live' })
    cvr.emit(offline)

    expect(heard).toEqual([
      'inbox:vrchat:connection',
      'first:vrchat:connection',
      'second:vrchat:connection',
      'inbox:chilloutvr:friend-offline',
      'first:chilloutvr:friend-offline',
      'second:chilloutvr:friend-offline'
    ])
  })

  it('hands everyone what friends did, and nothing when that cannot be told', () => {
    const news: FriendNews = {
      moves: [],
      hot: [{ platform: 'vrchat', instanceId: '100', friendCount: 2, worldName: null }]
    }
    const consume = vi.fn(() => news)
    const first = { consume: vi.fn() }
    const second = { consume: vi.fn() }
    const source = fakeAdapter()
    wireAdapterEvents({
      sources: [source.adapter],
      inbox: { consume: vi.fn() },
      friendMoves: { consume },
      consumers: { first, second }
    })

    source.emit(offline)
    expect(consume).toHaveBeenCalledExactlyOnceWith(offline)
    expect(first.consume).toHaveBeenLastCalledWith(offline, news)
    expect(second.consume).toHaveBeenLastCalledWith(offline, news)

    consume.mockImplementationOnce(() => {
      throw new Error('boom')
    })
    source.emit(offline)
    expect(first.consume).toHaveBeenLastCalledWith(offline, NO_NEWS)
  })

  it('gives inbox changes to the inbox only', () => {
    const heard: string[] = []
    const source = fakeAdapter()
    wireAdapterEvents({
      sources: [source.adapter],
      inbox: listener('inbox', heard),
      friendMoves: quiet,
      consumers: { other: listener('other', heard) }
    })

    source.emit({ type: 'inbox', platform: 'vrchat', change: { op: 'clear' } })

    expect(heard).toEqual(['inbox:vrchat:inbox'])
  })

  it('teardown unsubscribes every source and detaches its listener', () => {
    const heard: string[] = []
    const vrc = fakeAdapter()
    const cvr = fakeAdapter()
    const teardown = wireAdapterEvents({
      sources: [vrc.adapter, cvr.adapter],
      inbox: listener('inbox', heard),
      friendMoves: quiet,
      consumers: {}
    })

    teardown()
    expect(vrc.unsubscribe).toHaveBeenCalledOnce()
    expect(cvr.unsubscribe).toHaveBeenCalledOnce()

    vrc.emit(offline)
    cvr.emit(offline)
    expect(heard).toEqual([])
  })

  it('reaches everyone when some throw, and logs each failure under its name', () => {
    const heard: string[] = []
    const source = fakeAdapter()
    wireAdapterEvents({
      sources: [source.adapter],
      inbox: listener('inbox', heard, new Error('inbox boom')),
      friendMoves: quiet,
      consumers: {
        first: listener('first', heard, 'stringy failure'),
        // String() itself throws for null-prototype objects; without a total
        // formatter the guard's own catch block would rethrow and drop the rest.
        second: listener('second', heard, Object.create(null)),
        last: listener('last', heard)
      }
    })

    expect(() => source.emit(offline)).not.toThrow()

    expect(heard.map((line) => line.split(':')[0])).toEqual(['inbox', 'first', 'second', 'last'])
    const failure = (consumer: string, error: string): unknown[] => [
      'adapter event consumer failed',
      { consumer, eventType: 'friend-offline', error }
    ]
    expect(vi.mocked(log.warn).mock.calls).toEqual([
      failure('inbox', 'inbox boom'),
      failure('first', 'stringy failure'),
      failure('second', '[unformattable error]')
    ])
  })

  it('a throwing logger cannot keep the rest from hearing an event', () => {
    const heard: string[] = []
    const source = fakeAdapter()
    vi.mocked(log.warn).mockImplementationOnce(() => {
      throw new Error('log transport boom')
    })
    wireAdapterEvents({
      sources: [source.adapter],
      inbox: listener('inbox', heard),
      friendMoves: quiet,
      consumers: {
        first: listener('first', heard, new Error('boom')),
        last: listener('last', heard)
      }
    })

    expect(() => source.emit(offline)).not.toThrow()
    expect(heard).toContain('last:chilloutvr:friend-offline')
  })
})

describe('wireAdapterEvents roster catch-up', () => {
  it('with no window open, a reconnect reads the roster so the next change still alerts', async () => {
    const source = fakeAdapter()
    const alerts: FriendAlert[] = []
    const friendMoves = new FriendMoves({ nameOf: () => null, hotThreshold: () => 2 })
    const friendAlerts = new FriendAlerts({
      notify: (alert) => {
        alerts.push(alert)
        return true
      },
      clock: () => 0
    })
    const activityFeed = new ActivityFeed({
      saved: savedHistory(),
      now: () => 0,
      isEnabled: () => true,
      onChanged: () => undefined
    })
    const adapter = stubPlatformAdapter({
      getFriends: vi.fn().mockResolvedValue({ friends: [vrcFriend()], completeness: 'complete' })
    })
    const locationAuthority = new LocationAuthority()
    // The same hand-off as app.ts `onFriendRoster`.
    const readRoster = createFriendRosterReader(
      new Map([['vrchat', adapter]]),
      locationAuthority,
      new AppStatusService(() => 0),
      (platform, friends) => friendMoves.seedRoster(platform, friends)
    )
    wireAdapterEvents({
      sources: [source.adapter],
      inbox: { consume: vi.fn() },
      friendMoves,
      consumers: {
        locationAuthority,
        friendAlerts,
        activityFeed,
        rosterCatchUp: new RosterCatchUp({
          hasWindow: () => false,
          readRoster,
          logFailure: vi.fn()
        })
      }
    })
    await readRoster('vrchat')
    vi.mocked(adapter.getFriends).mockClear()

    // macOS keeps VRX running with its window closed; the socket reconnects.
    source.emit({ type: 'connection', platform: 'vrchat', health: 'live' })
    expect(adapter.getFriends).toHaveBeenCalledOnce()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const friend = vrcFriend({ presence: { state: 'active' } })
    source.emit({ type: 'friend-presence', platform: 'vrchat', friend })

    expect(alerts.map((alert) => alert.type)).toEqual(['online'])
    const { rows } = activityFeed.list({ platforms: ['vrchat'], filter: 'all', count: 10 })
    expect(rows.map((entry) => entry.kind)).toEqual(['online'])
  })
})
