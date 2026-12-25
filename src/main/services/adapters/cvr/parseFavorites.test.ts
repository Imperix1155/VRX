import { describe, expect, it } from 'vitest'
import { isCvrUserCategory, parseCvrCategories, parseCvrItemCategories } from './parseFavorites'

describe('the categories in a ChilloutVR account', () => {
  it('are the user’s own, never ChilloutVR’s', () => {
    expect(isCvrUserCategory('world', 'worlds_abc')).toBe(true)
    expect(isCvrUserCategory('friend', 'friends_abc')).toBe(true)
    for (const id of ['wrldmine', 'friends_abc', 'worlds_', 'worlds_a/b', 7, null]) {
      expect(isCvrUserCategory('world', id)).toBe(false)
    }
    for (const id of ['frndonline', 'friends_online', 'friends_offline', 'worlds_abc']) {
      expect(isCvrUserCategory('friend', id)).toBe(false)
    }
  })

  it('carry the names the user gave them', () => {
    const friends = [
      { id: 'friends_x', name: '  Best   pals ' },
      { id: 'friends_y', name: ' ' },
      { id: 'friends_x', name: 'Again' },
      { id: 'frndoffline', name: 'Off' },
      null
    ]
    expect(parseCvrCategories({ friends, worlds: 'nope' })).toEqual({
      friend: [
        { key: 'friends_x', name: 'Best pals', capacity: null },
        { key: 'friends_y', name: null, capacity: null }
      ],
      world: []
    })
    expect(() => parseCvrCategories(null)).toThrow('Unreadable')
  })

  it('of one person or world are certain, or not given at all', () => {
    const id = 'c4a1d0f2-6b8e-4c1d-9a7e-2f3b4c5d6e7f'
    expect(parseCvrItemCategories({ id, categories: ['worlds_a'] }, id)).toEqual(['worlds_a'])
    // The next write would drop whatever VRX could not read.
    for (const odd of [
      { id, categories: ['worlds_a', 3] },
      { id },
      { id: 'other', categories: [] }
    ]) {
      expect(() => parseCvrItemCategories(odd, id)).toThrow()
    }
  })
})
