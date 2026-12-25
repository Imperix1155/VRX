import { describe, expect, it, vi } from 'vitest'
import { vrcFriend } from '@shared/__testutils__/friends'
import { friendNews } from './services/__testutils__/friendNews'
import { signedInVrc } from './services/adapters/__testutils__/accountKit'
import { FriendAlerts, type FriendAlert } from './services/friendAlerts'
import { notificationPresenter } from './friendNotifications'

vi.mock('electron', () => ({ Notification: class {} }))

const ADA = 'usr_ada'
const WORLD = 'wrld_grid'

describe('an alert about a friend who hides where they are', () => {
  it.each([
    ['active', 'Ada joined The Grid', 'The Grid'],
    ['ask me', 'Ada joined a world', null],
    ['busy', 'Ada joined a world', null]
  ])('%s: "%s", although VRX knows the world', async (status, body, worldName) => {
    const kit = await signedInVrc()
    const { web, adapter } = kit
    const user = { id: ADA, displayName: 'Ada', status, tags: [] }
    web.on('GET /worlds/wrld_grid', { name: 'The Grid' })

    const alerts: FriendAlert[] = []
    const newsOf = friendNews()
    const friendAlerts = new FriendAlerts({
      clock: () => 0,
      notify: (alert) => {
        alerts.push(alert)
        return true
      }
    })
    const events = kit.listen()
    const stop = adapter.subscribe((event) => {
      if (event.type !== 'inbox') friendAlerts.consume(event, newsOf(event))
    })
    await vi.waitFor(() => expect(kit.sockets).toHaveLength(1))
    const { socket } = kit.sockets[0]!
    const say = (type: string, content: unknown): void =>
      socket.fire('message', JSON.stringify({ type, content: JSON.stringify(content) }))
    socket.fire('open')
    const friend = vrcFriend({ platformUserId: ADA })
    newsOf({ type: 'friend-added', platform: 'vrchat', friend })
    // Somebody else is in that world, so its name is known.
    const other = { ...user, id: 'usr_bo', displayName: 'Bo', status: 'active' }
    say('friend-location', { userId: other.id, user: other, location: `${WORLD}:1` })
    await vi.waitFor(() => expect(events.map(({ type }) => type)).toContain('world-metadata'))
    expect(alerts).toEqual([])

    say('friend-online', { userId: ADA, user, location: `${WORLD}:2` })
    // One arrival, one toast: "joined" speaks for "came online" too.
    expect(alerts).toMatchObject([{ type: 'in-game', worldName }])
    expect(notificationPresenter(alerts[0]!).body).toBe(body)
    stop()
  })
})
