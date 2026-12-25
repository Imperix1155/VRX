import { expect, it } from 'vitest'
import { parseAccountNote } from './AccountNoteAdapter'

it('reads the note on a person as it was written', () => {
  expect(parseAccountNote({ id: 'A1', note: ' met at the pug\n' }, 'a1')).toBe(' met at the pug\n')
  expect(parseAccountNote({ id: 'a1', note: '' }, 'a1')).toBe('')
  expect(parseAccountNote({ id: 'a1', note: null }, 'a1')).toBe('')
})

it('says so when a reply does not tell: a write would replace what it never saw', () => {
  expect(parseAccountNote({ id: 'a1' }, 'a1')).toBeNull()
  expect(parseAccountNote({ id: 'a1', note: 7 }, 'a1')).toBeNull()
  expect(() => parseAccountNote({ id: 'a2', note: 'x' }, 'a1')).toThrow('not about')
})
