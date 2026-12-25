import { expect, it } from 'vitest'
import { parseCvrFriends } from './parseFriends'

const ALICE = 'aaaaaaaa-0000-4000-8000-000000000001'
const BOB = 'aaaaaaaa-0000-4000-8000-000000000002'

it('reads a friend with an id and a name, whatever else is odd', () => {
  const picture = 'https://files.example/alice.png'
  const { friends, complete, categories } = parseCvrFriends([
    { id: ALICE.toUpperCase(), name: ' Alice ', imageUrl: picture, categories: ['friends_a'] },
    { id: BOB, name: 'Bob', imageUrl: 42, categories: 'odd', extra: {} },
    { id: ALICE, name: 'Alice once more' }
  ])
  expect(friends.map((friend) => [friend.platformUserId, friend.displayName])).toEqual([
    [ALICE, 'Alice'],
    [BOB, 'Bob']
  ])
  expect(friends.map((friend) => friend.avatarUrl)).toEqual([picture, null])
  expect(complete).toBe(true)
  expect([...categories]).toEqual([
    [ALICE, ['friends_a']],
    [BOB, []]
  ])
})

it('says when somebody could not be read', () => {
  const alice = { id: ALICE, name: 'Alice' }
  for (const odd of [{ id: 'odd', name: 'Odd' }, { id: BOB }, { id: BOB, name: ' ' }, null]) {
    expect(parseCvrFriends([odd, alice])).toMatchObject({
      friends: [{ displayName: 'Alice' }],
      complete: false
    })
  }
  expect(parseCvrFriends([])).toMatchObject({ friends: [], complete: true })
  expect(() => parseCvrFriends({ friends: [] })).toThrow('no list')
})
