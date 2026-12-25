import { afterEach, describe, expect, it, vi } from 'vitest'
import { vrcFriend } from '@shared/__testutils__/friends'
import { VrcAdapter } from './services/adapters/VrcAdapter'
import type { MetadataResolver } from './services/adapters/MetadataResolver'
import type { WorldMeta } from './services/adapters/vrchat/WorldResolver'
import { FriendAlerts, type FriendAlert } from './services/friendAlerts'
import { friendNews } from './services/__testutils__/friendNews'
import {
  instantAdmission,
  jsonResponse,
  markVrcSessionEstablished
} from './services/adapters/__testutils__/adapterTestKit'
import { notificationPresenter } from './friendNotifications'
import { FakeSocket } from './services/adapters/__testutils__/fakeSocket'

vi.mock('electron', () => ({ Notification: class {} }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('live pipeline notification privacy', () => {
  it.each(['ask me', 'busy', 'active'])(
    'masks hidden cached world metadata in the arrival alert (%s)',
    async (status) => {
      const alerts: FriendAlert[] = []
      const newsOf = friendNews()
      const friendAlerts = new FriendAlerts({
        clock: () => 0,
        notify: (alert) => {
          alerts.push(alert)
          return true
        }
      })
      const socket = new FakeSocket()
      const dial = vi.fn(() => socket)
      const fetchMock = vi.fn((url: string) => {
        if (url.endsWith('/auth'))
          return Promise.resolve(jsonResponse({ token: 'synthetic-token' }))
        if (url.includes('/worlds/'))
          return Promise.resolve(jsonResponse({ name: 'Hidden cached world', capacity: 10 }))
        return Promise.reject(new Error('Unexpected synthetic request'))
      })
      vi.stubGlobal('fetch', fetchMock)
      const adapter = new VrcAdapter(
        { load: () => 'auth=synthetic', save: () => {}, delete: () => {} },
        instantAdmission(),
        { socketFactory: dial }
      )
      markVrcSessionEstablished(adapter)
      const unsubscribe = adapter.subscribe((event) => {
        if (event.type !== 'inbox') friendAlerts.consume(event, newsOf(event))
      })
      try {
        await vi.waitFor(() => expect(dial).toHaveBeenCalled())
        socket.fire('open')
        const friend = vrcFriend({ platformUserId: 'usr_synthetic' })
        newsOf({ type: 'friend-added', platform: 'vrchat', friend })
        const resolver = (adapter as unknown as { worldResolver: MetadataResolver<WorldMeta> })
          .worldResolver
        await resolver.resolve('wrld_synthetic')
        const user = { id: 'usr_synthetic', displayName: 'Synthetic Friend', status, tags: [] }
        const send = (type: string, content: unknown): void =>
          socket.fire('message', JSON.stringify({ type, content: JSON.stringify(content) }))
        send('friend-online', { userId: user.id, user, location: 'wrld_synthetic:12345' })
        // One arrival, one toast: "joined" speaks for "came online" too.
        expect(alerts.map((alert) => alert.type)).toEqual(['in-game'])
        const presented = alerts.map(notificationPresenter)
        expect(presented[0]?.body).toBe(
          status === 'active'
            ? 'Synthetic Friend joined Hidden cached world'
            : 'Synthetic Friend joined a world'
        )
        if (status !== 'active')
          expect(alerts.every((alert) => alert.worldName === null)).toBe(true)
      } finally {
        unsubscribe()
      }
    }
  )
})
