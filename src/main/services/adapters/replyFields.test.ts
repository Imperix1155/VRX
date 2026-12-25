import { describe, expect, it } from 'vitest'
import {
  cleanText,
  imageUrl,
  isoDate,
  listIn,
  ownText,
  readList,
  record,
  recordOf,
  text,
  wholeNumber
} from './replyFields'

const NONE = [undefined, null, 7, true, [], {}]

describe('what a reply holds', () => {
  it('is a record, one about something, or a list', () => {
    expect(record({ a: 1 })).toEqual({ a: 1 })
    for (const odd of [undefined, null, 'a', 7, [1]]) expect(record(odd)).toBeNull()
    // Ids may come back in other letters.
    expect(recordOf({ id: 'ABC', name: 'x' }, 'abc')).toMatchObject({ name: 'x' })
    for (const odd of [{ id: 'abd' }, { id: 7 }, {}, null, ['abc']]) {
      expect(() => recordOf(odd, 'abc')).toThrow('not about')
    }
    expect(listIn([1])).toEqual([1])
    for (const odd of [undefined, null, {}, 'abc']) expect(() => listIn(odd)).toThrow('no list')
  })

  it('may be text, a count, a picture or a date', () => {
    expect(text(' Ada ')).toBe('Ada')
    expect(text('a'.repeat(3_000))).toHaveLength(2_048)
    for (const odd of ['', '  ', ...NONE]) expect(text(odd)).toBeNull()

    expect([0, 7].map(wholeNumber)).toEqual([0, 7])
    for (const odd of [-1, 1.5, 2 ** 53, NaN, '7', null]) expect(wholeNumber(odd)).toBeNull()

    const picture = 'https://files.example/1.png'
    expect(imageUrl('', null, picture, 'https://files.example/2.png')).toBe(picture)
    const long = `https://files.example/${'a'.repeat(2_048)}`
    for (const odd of ['http://files.example/1.png', 'file:///etc/x', 'x', '', long, ...NONE]) {
      expect(imageUrl(odd)).toBeNull()
    }

    expect(isoDate('2026-07-06T10:00:00+02:00')).toBe('2026-07-06T08:00:00.000Z')
    for (const odd of ['none', '', `2026${' '.repeat(64)}`, ...NONE])
      expect(isoDate(odd)).toBeNull()
  })
})

describe('a field the user edits', () => {
  it('is empty only when the platform says so', () => {
    expect([' hi ', '', null, undefined].map(ownText)).toEqual(['hi', '', '', ''])
    // Saved over, whatever this was would be gone.
    for (const odd of [7, [], {}, false]) expect(() => ownText(odd)).toThrow('no text')
  })
})

describe('text for a tight place', () => {
  it('is one line without anything that moves what stands beside it', () => {
    expect(cleanText(' a \t b\r\nc ', 99)).toBe('a b c')
    expect(cleanText('\u202eabc\u2066\u200f', 99)).toBe('abc')
    expect(cleanText('a\u0000b\u0085c', 99)).toBe('a b c')
    for (const odd of ['', ' \n ', '\u202e', ...NONE]) expect(cleanText(odd, 99)).toBeNull()
  })

  it('is cut at a whole character, with a mark that it was', () => {
    expect(cleanText('abcd', 4)).toBe('abcd')
    expect(cleanText('abcde', 4)).toBe('abc…')
    expect(cleanText('ab cde', 4)).toBe('ab…')
    expect(cleanText('🐍🐍🐍', 3)).toBe('🐍🐍🐍')
    expect(cleanText('🐍🐍🐍', 2)).toBe('🐍…')
  })

  it('may keep the writer’s lines, one blank one at a time', () => {
    expect(cleanText('a  \r\n  b\n\n\n\n c\td', 99, true)).toBe('a\nb\n\nc d')
  })
})

describe('a list', () => {
  const read = (entry: unknown): string | null => text(entry)
  const same = (item: string): string => item.toLowerCase()

  it('holds each thing once, the first one that can be read', () => {
    expect(readList(['a', 'B', 'b'], read, same)).toEqual({ items: ['a', 'B'], complete: true })
  })

  it('is not whole when an entry cannot be read, or VRX keeps no more', () => {
    expect(readList(['a', 7], read, same)).toEqual({ items: ['a'], complete: false })
    expect(readList(['a', 'b'], read, same, 2)).toEqual({ items: ['a', 'b'], complete: true })
    expect(readList(['a', 'b', 'c'], read, same, 2)).toEqual({ items: ['a', 'b'], complete: false })
    // One it has already takes no place.
    expect(readList(['a', 'b', 'A'], read, same, 2)).toMatchObject({ complete: true })
  })
})
