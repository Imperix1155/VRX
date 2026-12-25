import { expect, it } from 'vitest'
import { instanceLabels, parseInstanceOptions } from './instanceOptions'

const names = parseInstanceOptions({
  categories: [
    { deleted: false, id: 'icat_1', name: 'Hangout', iconUrl: 'vrchat://hangout', order: 0 },
    { deleted: true, id: 'icat_2', name: 'Other' },
    { deleted: false, id: 'icat_3', name: '  ' },
    { deleted: false, name: 'No id' },
    'odd'
  ],
  vibes: [
    { deleted: false, id: 'ivib_1', title: '  cozy \n' },
    { deleted: false, id: 'ivib_2', title: 'adventure' },
    { deleted: false, id: 'ivib_3', title: 'loud' },
    { deleted: false, id: 'ivib_4', title: 'late' },
    { deleted: true, id: 'ivib_5', title: 'gone' }
  ]
})

it('knows the categories and vibes that are in use by name', () => {
  expect([...names]).toEqual([
    ['icat_1', 'Hangout'],
    ['ivib_1', 'cozy'],
    ['ivib_2', 'adventure'],
    ['ivib_3', 'loud'],
    ['ivib_4', 'late']
  ])
  for (const odd of [null, {}, { categories: [], vibes: null }]) {
    expect(() => parseInstanceOptions(odd)).toThrow('no list')
  }
})

it('says what a room is, the vibe its host put first in front, three at most', () => {
  const vibeIds = ['ivib_1', 'ivib_5', 'ivib_2', 'ivib_3', 'ivib_1', 'ivib_4']
  expect(instanceLabels({ categoryId: 'icat_1', displayVibeId: 'ivib_2', vibeIds }, names)).toEqual(
    { category: 'Hangout', vibes: ['adventure', 'cozy', 'loud'] }
  )
  // One in front that is not among them is none.
  expect(instanceLabels({ displayVibeId: 'ivib_2', vibeIds: ['ivib_1', 4] }, names)).toEqual({
    category: null,
    vibes: ['cozy']
  })
})

it('shows nothing it has no name for', () => {
  const none = { category: null, vibes: [] }
  const room = { categoryId: 'icat_1', vibeIds: ['ivib_1'] }
  expect(instanceLabels(room, new Map())).toEqual(none)
  expect(instanceLabels({ categoryId: 'icat_9', vibeIds: ['ivib_9'] }, names)).toEqual(none)
  expect(instanceLabels({ categoryId: { id: 'icat_1' }, vibeIds: 'ivib_1' }, names)).toEqual(none)
})
