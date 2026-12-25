import { expect, it } from 'vitest'
import { parseCvrInstance } from './parseInstance'

const PAL = 'aaaaaaaa-0000-4000-8000-000000000001'
const picture = 'https://files.example/1.png'
const whole = {
  id: 'i+abc',
  name: 'whatever its host wrote',
  world: { id: 'w-1', name: ' SunDown ', imageUrl: picture },
  group: { id: 'g-1', name: ' Users ', image: picture },
  currentPlayerCount: 5,
  members: [{ id: PAL.toUpperCase(), name: ' Pal ' }]
}

it('reads the world, the group and who is in there', () => {
  expect(parseCvrInstance(whole)).toEqual({
    worldId: 'w-1',
    worldName: 'SunDown',
    worldImageUrl: picture,
    groupId: 'g-1',
    groupName: 'Users',
    groupImageUrl: picture,
    playerCount: 5,
    members: [{ platformUserId: PAL, displayName: 'Pal' }]
  })
})

it('leaves out what is missing, and is nothing without an id', () => {
  expect(Object.values(parseCvrInstance({ id: 'i+abc' })!)).toEqual(Array(8).fill(null))
  for (const odd of [{ ...whole, id: undefined }, { ...whole, id: ' ' }, null, []]) {
    expect(parseCvrInstance(odd)).toBeNull()
  }
})

it.each([null, { name: 'Users' }, { id: 'g-1', name: '  ', image: picture }])(
  'shows no group VRX cannot name (%j)',
  (group) => {
    expect(parseCvrInstance({ ...whole, group })).toMatchObject({
      worldId: 'w-1',
      groupId: null,
      groupName: null,
      groupImageUrl: null
    })
  }
)

it('knows who is in there one by one, or not at all', () => {
  const members = [{ id: 'odd', name: 'Odd' }, { id: PAL, name: ' ' }, 'odd', ...whole.members]
  expect(parseCvrInstance({ ...whole, members })?.members).toHaveLength(1)
  expect(parseCvrInstance({ ...whole, members: 'everyone' })?.members).toBeNull()
  const crowd = Array.from({ length: 201 }, (_, index) => ({
    id: PAL.slice(0, -3) + String(index).padStart(3, '0'),
    name: 'Pal'
  }))
  expect(parseCvrInstance({ ...whole, members: crowd })?.members).toHaveLength(200)
})
