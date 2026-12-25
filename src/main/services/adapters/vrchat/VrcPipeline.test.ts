import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AdapterEvent } from '@shared/types'
import type { OwnStatus } from '@shared/ownProfile'
import { FakeSocket } from '../__testutils__/fakeSocket'
import { VRC_REMOVED_FRIEND_GRACE_MS, VrcPipeline } from './VrcPipeline'

const ALICE = {
  id: 'usr_1',
  displayName: 'Alice',
  currentAvatarThumbnailImageUrl: 'https://example.com/a.png',
  status: 'join me',
  statusDescription: 'exploring',
  tags: ['system_trust_known']
}
const about = { userId: 'usr_1', user: ALICE }
const PLACE = 'wrld_abc:123~region(us)'

interface Rig {
  /** Says one thing the way VRChat does, `content` as JSON inside the JSON. */
  say: (type: string, content: unknown) => AdapterEvent | undefined
  /** Says one thing with `content` as it is. */
  sayRaw: (frame: unknown) => AdapterEvent | undefined
  statuses: OwnStatus[]
  urls: string[]
}

const open: VrcPipeline[] = []

async function connected(now?: () => number): Promise<Rig> {
  const socket = new FakeSocket()
  const events: AdapterEvent[] = []
  const statuses: OwnStatus[] = []
  const urls: string[] = []
  const pipeline = new VrcPipeline({
    tokenProvider: () => Promise.resolve('token&1'),
    onEvent: (event) => events.push(event),
    onOwnStatus: (status) => statuses.push(status),
    socketFactory: (url) => {
      urls.push(url)
      return socket
    },
    now
  })
  open.push(pipeline)
  pipeline.start()
  await vi.waitFor(() => expect(urls).toHaveLength(1))
  socket.fire('open')
  const sayRaw = (frame: unknown): AdapterEvent | undefined => {
    events.length = 0
    socket.fire('message', JSON.stringify(frame))
    expect(events.length).toBeLessThan(2)
    return events[0]
  }
  const say = (type: string, content: unknown): AdapterEvent | undefined =>
    sayRaw({ type, content: JSON.stringify(content) })
  return { say, sayRaw, statuses, urls }
}

afterEach(() => {
  for (const pipeline of open.splice(0)) pipeline.stop()
})

it('signs in with a token in its address', async () => {
  const { urls } = await connected()
  expect(urls).toEqual(['wss://pipeline.vrchat.cloud/?authToken=token%261'])
})

describe('what a friend did on VRChat', () => {
  it('says who they are and where', async () => {
    const { say } = await connected()
    expect(say('friend-online', { ...about, location: PLACE })).toMatchObject({
      type: 'friend-presence',
      platform: 'vrchat',
      friend: {
        platformUserId: 'usr_1',
        displayName: 'Alice',
        presence: { state: 'in-game' },
        status: 'join-me',
        trustRank: 'user',
        instance: { worldId: 'wrld_abc', region: 'us' }
      }
    })
  })

  it.each<[string, string, unknown, object]>([
    [
      'goes by its own place, not the older one in their record',
      'friend-location',
      { userId: 'usr_1', user: { ...ALICE, location: 'wrld_old:1' }, location: 'traveling' },
      { presence: { state: 'in-game' }, instance: null }
    ],
    [
      'goes by their record when it names no place',
      'friend-online',
      { userId: 'usr_1', user: { ...ALICE, location: PLACE } },
      { presence: { state: 'in-game' }, instance: { worldId: 'wrld_abc' } }
    ],
    [
      'puts nobody into a world from the website',
      'friend-active',
      { userid: 'usr_1', user: { ...ALICE, location: PLACE }, location: PLACE },
      { presence: { state: 'active' }, instance: null }
    ],
    [
      'keeps the picture they have now',
      'friend-online',
      {
        userId: 'usr_1',
        user: { ...ALICE, iconUrl: 'https://api.vrchat.cloud/api/1/file/file_1/2/file' }
      },
      { avatarUrl: 'https://api.vrchat.cloud/api/1/image/file_1/2/256' }
    ]
  ])('%s', async (_, type, content, friend) => {
    const { say } = await connected()
    expect(say(type, content)).toMatchObject({ type: 'friend-presence', friend })
  })

  it('may be that they left, or that they changed their profile', async () => {
    const { say, sayRaw } = await connected()
    const offline = { type: 'friend-offline', platform: 'vrchat', platformUserId: 'usr_1' }
    expect(say('friend-offline', { userId: 'usr_1' })).toEqual(offline)
    // It comes as JSON inside JSON; plain JSON is understood as well.
    expect(sayRaw({ type: 'friend-offline', content: { userId: 'usr_1' } })).toEqual(offline)
    expect(say('friend-update', about)).toMatchObject({
      type: 'friend-updated',
      friend: { displayName: 'Alice' }
    })
  })

  it.each([
    ['online', 'in-game', { worldId: 'wrld_abc' }],
    ['offline', 'offline', null],
    ['active', 'active', null],
    [undefined, 'active', null]
  ])('may be that they became one, who is %s now', async (state, shown, instance) => {
    const { say } = await connected()
    const user = { ...ALICE, state, location: PLACE }
    expect(say('friend-add', { userId: 'usr_1', user })).toMatchObject({
      type: 'friend-added',
      friend: { presence: { state: shown }, instance }
    })
  })

  it('is not taken from somebody who was just removed', async () => {
    let now = 1_000_000
    const { say } = await connected(() => now)
    const removed = { type: 'friend-removed', platform: 'vrchat', platformUserId: 'usr_1' }
    expect(say('friend-delete', { userId: 'usr_1' })).toEqual(removed)
    now += VRC_REMOVED_FRIEND_GRACE_MS - 1
    for (const type of ['friend-location', 'friend-online', 'friend-active']) {
      expect(say(type, about)).toBeUndefined()
    }
    // Added back, they are one again at once.
    expect(say('friend-add', about)).toBeDefined()
    expect(say('friend-online', about)).toBeDefined()
    // What comes this long after a removal is no late message any more.
    say('friend-delete', { userId: 'usr_1' })
    say('friend-delete', { userId: 'usr_2' })
    now += VRC_REMOVED_FRIEND_GRACE_MS
    expect(say('friend-online', about)).toBeDefined()
  })

  it('is dropped when it does not say who, or names two people', async () => {
    const { say, sayRaw } = await connected()
    const names = ['friend-online', 'friend-active', 'friend-add', 'friend-update']
    for (const type of names) {
      expect(say(type, { ...about, userId: 'usr_other' })).toBeUndefined()
      expect(say(type, { userId: 'usr_1' })).toBeUndefined()
      expect(sayRaw({ type })).toBeUndefined()
      expect(sayRaw({ type, content: '{broken' })).toBeUndefined()
    }
    for (const type of ['friend-offline', 'friend-delete', 'an-event-of-the-future']) {
      expect(say(type, {})).toBeUndefined()
    }
    for (const odd of [null, 7, 'text', [], {}, { type: 7 }]) expect(sayRaw(odd)).toBeUndefined()
  })
})

describe('what arrives for the inbox', () => {
  it('is an invite or a request', async () => {
    const { say } = await connected()
    const invite = {
      id: 'not_1',
      type: 'invite',
      senderUserId: 'usr_a',
      senderUsername: 'Alice',
      details: { worldId: 'wrld_x:1~private(usr_a)', worldName: 'The Great Pug' }
    }
    expect(say('notification', invite)).toEqual({
      type: 'inbox',
      platform: 'vrchat',
      change: {
        op: 'add',
        entries: [
          {
            sourceId: 'not_1',
            kind: 'invite',
            senderId: 'usr_a',
            senderName: 'Alice',
            worldName: 'The Great Pug',
            location: { worldId: 'wrld_x', instanceId: '1~private(usr_a)' }
          }
        ]
      }
    })
    expect(say('notification', { ...invite, type: 'votetokick' })).toBeUndefined()
    expect(say('notification', { type: 'invite' })).toBeUndefined()
    expect(say('notification-v2', invite)).toBeUndefined()
  })

  it('goes again when it was answered or hidden elsewhere', async () => {
    const { say, sayRaw } = await connected()
    const gone = (id: string): object => ({
      type: 'inbox',
      platform: 'vrchat',
      change: { op: 'remove', sourceIds: [id] }
    })
    // The id comes bare, as JSON text, or in the record of an answer.
    expect(sayRaw({ type: 'hide-notification', content: 'not_1' })).toEqual(gone('not_1'))
    expect(say('hide-notification', 'not_2')).toEqual(gone('not_2'))
    const answer = { notificationId: 'not_3', receiverId: 'usr_me', responseId: 'not_9' }
    expect(say('response-notification', answer)).toEqual(gone('not_3'))
    expect(sayRaw({ type: 'clear-notification', content: '' })).toEqual({
      type: 'inbox',
      platform: 'vrchat',
      change: { op: 'clear' }
    })
    // Seen is not answered.
    expect(sayRaw({ type: 'see-notification', content: 'not_5' })).toBeUndefined()
    expect(sayRaw({ type: 'hide-notification', content: 'a b' })).toBeUndefined()
  })
})

it('says which status the user has now, and nothing else about them', async () => {
  const { say, statuses } = await connected()
  for (const user of [{ status: 'busy' }, { status: 'ask me' }, { bio: 'hi' }, { status: 'odd' }]) {
    expect(say('user-update', { userId: 'usr_me', user })).toBeUndefined()
  }
  expect(statuses).toEqual(['dnd', 'ask-me'])
})
