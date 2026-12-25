import { describe, expect, it } from 'vitest'
import {
  parseVrcFriend,
  parseVrcStates,
  smallerPicture,
  vrcPicture,
  vrcStatus
} from './parseFriend'

const FILE = 'https://api.vrchat.cloud/api/1/file/file_00000000-0000-0000-0000-000000000001/2'
const SMALLER = 'https://api.vrchat.cloud/api/1/image/file_00000000-0000-0000-0000-000000000001/2'

describe('parseVrcFriend', () => {
  it('reads what VRX shows', () => {
    const wire = {
      id: 'usr_1',
      displayName: ' Ada ',
      iconUrl: 'https://assets.vrchat.com/icon.png',
      status: 'ask me',
      statusDescription: 'Having fun!',
      tags: ['system_trust_known', 'language_eng'],
      location: 'wrld_a:123~region(eu)',
      last_platform: 'standalonewindows'
    }
    expect(parseVrcFriend(wire, () => 'in-game')).toEqual({
      platform: 'vrchat',
      platformUserId: 'usr_1',
      displayName: 'Ada',
      avatarUrl: 'https://assets.vrchat.com/icon.png',
      presence: { state: 'in-game' },
      status: 'ask-me',
      statusDescription: 'Having fun!',
      trustRank: 'user',
      instance: expect.objectContaining({ worldId: 'wrld_a', instanceId: '123~region(eu)' })
    })
  })

  it('needs only the id and the name', () => {
    expect(parseVrcFriend({ id: 'usr_1', displayName: 'Ada' }, () => 'offline')).toMatchObject({
      avatarUrl: null,
      status: null,
      statusDescription: null,
      trustRank: null,
      instance: null
    })
    for (const none of [null, 'usr_1', { id: 'usr_1' }, { displayName: 'Ada' }]) {
      expect(parseVrcFriend(none, () => 'offline')).toBeNull()
    }
  })

  it.each([
    ['join me', 'join-me'],
    ['active', 'online'],
    ['ask me', 'ask-me'],
    ['Busy', 'dnd'],
    ['offline', null],
    [null, null],
    [7, null],
    // Something new, or a word that every object has: they are there at least.
    ['be right back', 'online'],
    ['toString', 'online']
  ])('reads the status %j as %j, wherever they are', (status, expected) => {
    const wire = { id: 'usr_1', displayName: 'Ada', status }
    expect(parseVrcFriend(wire, () => 'offline')?.status).toBe(expected)
  })
})

it('vrcStatus knows only what a user can pick', () => {
  expect(['join me', 'ACTIVE', 'offline', 'be right back', null].map(vrcStatus)).toEqual([
    'join-me',
    'online',
    null,
    null,
    null
  ])
})

describe('parseVrcStates', () => {
  const me = { onlineFriends: ['a', 'both'], activeFriends: ['b', 'both'], offlineFriends: ['c'] }

  it('says where each friend is', () => {
    const stateOf = parseVrcStates(me)!
    expect(['a', 'b', 'both', 'c', 'nobody'].map(stateOf)).toEqual([
      'in-game',
      'active',
      'in-game',
      'offline',
      'offline'
    ])
  })

  it.each(['onlineFriends', 'activeFriends', 'offlineFriends'])(
    'does not take a missing or odd %s for “nobody”',
    (field) => {
      for (const odd of [undefined, null, 'a', [42]]) {
        expect(parseVrcStates({ ...me, [field]: odd })).toBeNull()
      }
    }
  )
})

describe('vrcPicture', () => {
  it('takes the picture somebody chose before their avatar’s', () => {
    const order = [
      'iconUrl',
      'userIcon',
      'profilePicOverrideThumbnail',
      'currentAvatarThumbnailImageUrl',
      'currentAvatarImageUrl'
    ]
    const user = Object.fromEntries(order.map((field) => [field, `https://a.example/${field}.png`]))
    for (const field of order) {
      expect(vrcPicture(user)).toBe(`https://a.example/${field}.png`)
      // Not set, as VRChat says it.
      user[field] = ''
    }
    expect(vrcPicture(user)).toBeNull()
  })

  it('asks for a smaller copy of an uploaded one', () => {
    expect(vrcPicture({ iconUrl: `${FILE}/file` })).toBe(`${SMALLER}/256`)
    expect(vrcPicture({ currentAvatarImageUrl: FILE })).toBe(`${SMALLER}/256`)
    expect(smallerPicture(`${FILE}/file/`, 512)).toBe(`${SMALLER}/512`)
  })

  it.each([
    `${SMALLER}/256`,
    'https://files.vrchat.cloud/profile.png',
    FILE.replace('.cloud', '.cloud.evil.test'),
    FILE.replace('.cloud', '.cloud:8443'),
    FILE.replace('api.vrchat', 'user:password@api.vrchat')
  ])('leaves any other address for the picture cache to judge: %s', (url) => {
    expect(vrcPicture({ iconUrl: url })).toBe(url)
  })
})
