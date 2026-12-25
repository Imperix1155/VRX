import { expect, it } from 'vitest'
import { parseVrcBlockList } from './parseBlocked'

const ID = 'usr_11111111-2222-3333-4444-555555555555'
const OTHER = 'usr_99999999-2222-3333-4444-555555555555'

it('finds whom the user blocks among all they did about others', () => {
  const block = { type: 'block', targetUserId: ID }
  expect(
    parseVrcBlockList([
      { type: 'mute', targetUserId: OTHER },
      block,
      { type: 'interactOff', targetUserId: OTHER },
      null,
      block
    ])
  ).toEqual({ items: [ID], complete: true })
  expect(parseVrcBlockList([])).toEqual({ items: [], complete: true })
})

it('says when a block does not tell whom, and takes nothing but a list', () => {
  expect(parseVrcBlockList([{ type: 'block', targetUserId: 7 }])).toEqual({
    items: [],
    complete: false
  })
  for (const odd of [null, { type: 'block', targetUserId: ID }]) {
    expect(() => parseVrcBlockList(odd)).toThrow('no list')
  }
})
