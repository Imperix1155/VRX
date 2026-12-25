import { expect, it } from 'vitest'
import { parseWorldRating } from './parseWorldRating'

it('reads a like, a dislike or no rating, and nothing else', () => {
  expect(parseWorldRating({ value: 'like', count: 12 })).toBe('like')
  expect(parseWorldRating({ value: 'dislike' })).toBe('dislike')
  expect(parseWorldRating({ value: null })).toBeNull()
  for (const odd of [null, 'like', ['like'], {}, { value: 'LIKE' }, { value: '' }, { value: 1 }]) {
    expect(() => parseWorldRating(odd)).toThrow('Unreadable')
  }
})
