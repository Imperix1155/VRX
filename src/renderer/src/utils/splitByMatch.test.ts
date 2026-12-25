import { describe, expect, it } from 'vitest'
import { matches, splitByMatch } from './splitByMatch'

describe('splitByMatch', () => {
  it('matches without regard to case while preserving the original text', () => {
    expect(splitByMatch('VRChat Friend', 'chat')).toEqual([
      { text: 'VR', isMatch: false },
      { text: 'Chat', isMatch: true },
      { text: ' Friend', isMatch: false }
    ])
  })

  it('matches precomposed diacritics against an unaccented query', () => {
    expect(splitByMatch('José', 'jose')).toEqual([{ text: 'José', isMatch: true }])
  })

  it('keeps decomposed combining marks inside the highlighted segment', () => {
    expect(splitByMatch('Jose\u0301 Alvarez', 'jose')).toEqual([
      { text: 'Jose\u0301', isMatch: true },
      { text: ' Alvarez', isMatch: false }
    ])
  })

  it('keeps Japanese voicing marks: ば does not match は, and ガ does not match カ', () => {
    expect(splitByMatch('はなこ', 'ば')).toEqual([{ text: 'はなこ', isMatch: false }])
    expect(splitByMatch('カズ', 'ガ')).toEqual([{ text: 'カズ', isMatch: false }])
    expect(splitByMatch('ばなな', 'ば')[0]).toEqual({ text: 'ば', isMatch: true })
    expect(splitByMatch('ガズ', 'ガ')[0]).toEqual({ text: 'ガ', isMatch: true })
  })

  it('matches full-width and half-width forms', () => {
    expect(splitByMatch('ＶＲＣｈａｔ太郎', 'vrchat')).toEqual([
      { text: 'ＶＲＣｈａｔ', isMatch: true },
      { text: '太郎', isMatch: false }
    ])
    expect(splitByMatch('ﾀﾛｳ', 'タロウ')).toEqual([{ text: 'ﾀﾛｳ', isMatch: true }])
    expect(splitByMatch('ｶﾞｽ', 'ガ')).toEqual([
      { text: 'ｶﾞ', isMatch: true },
      { text: 'ｽ', isMatch: false }
    ])
  })

  it('matches hiragana and katakana both ways, keeping the voicing rule', () => {
    expect(splitByMatch('タロウ', 'たろう')).toEqual([{ text: 'タロウ', isMatch: true }])
    expect(splitByMatch('ねこ太郎', 'ネコ')).toEqual([
      { text: 'ねこ', isMatch: true },
      { text: '太郎', isMatch: false }
    ])
    expect(splitByMatch('ﾀﾛｳ', 'たろう')).toEqual([{ text: 'ﾀﾛｳ', isMatch: true }])
    expect(splitByMatch('ｶﾞｽ', 'が')[0]).toEqual({ text: 'ｶﾞ', isMatch: true })
    expect(splitByMatch('ヴィ', 'ゔぃ')).toEqual([{ text: 'ヴィ', isMatch: true }])
    expect(splitByMatch('ヽ', 'ゝ')).toEqual([{ text: 'ヽ', isMatch: true }])
    expect(splitByMatch('カズ', 'が')).toEqual([{ text: 'カズ', isMatch: false }])
    // A voiced letter with no hiragana twin still joins its half-width mark.
    expect(splitByMatch('ヷ', 'ﾜﾞ')).toEqual([{ text: 'ヷ', isMatch: true }])
  })

  it('splits every non-overlapping occurrence', () => {
    expect(splitByMatch('Banana', 'an')).toEqual([
      { text: 'B', isMatch: false },
      { text: 'an', isMatch: true },
      { text: 'an', isMatch: true },
      { text: 'a', isMatch: false }
    ])
  })

  it.each(['ΟΣ', 'ος', 'οσ'])('uses the same Sigma fold for name and query %s', (query) => {
    expect(splitByMatch('ΟΣ', query)).toEqual([{ text: 'ΟΣ', isMatch: true }])
  })

  it.each([
    ['갂', 'ᆩ'],
    ['각', 'ᄀ'],
    ['각', '각']
  ])('preserves original Hangul %s when matching %s', (name, query) => {
    const parts = splitByMatch(name, query)
    expect(parts.map((part) => part.text).join('')).toBe(name)
    expect(parts.some((part) => part.isMatch)).toBe(true)
  })

  it('does not duplicate a syllable when multiple decomposed units match', () => {
    const overlaps = splitByMatch('가가가가', 'ᅡᄀ')
    expect(overlaps.map((part) => part.text).join('')).toBe('가가가가')
    expect(overlaps.every((part) => part.isMatch)).toBe(true)
    expect(splitByMatch('까', 'ᄁ')).toEqual([{ text: '까', isMatch: true }])
    expect(splitByMatch('각각', 'ᅡ')).toEqual([
      { text: '각', isMatch: true },
      { text: '각', isMatch: true }
    ])
    expect(splitByMatch('힣', 'ᇂ')).toEqual([{ text: '힣', isMatch: true }])
  })

  it('returns one unmatched segment when the query is empty or absent', () => {
    expect(splitByMatch('Alice', '')).toEqual([{ text: 'Alice', isMatch: false }])
    expect(splitByMatch('Alice', 'zed')).toEqual([{ text: 'Alice', isMatch: false }])
  })
})

describe('matches', () => {
  it('finds what splitByMatch would mark, and everything for an empty search', () => {
    expect(matches('José Alvarez', 'jose')).toBe(true)
    expect(matches('José Alvarez', 'zed')).toBe(false)
    expect(matches('', 'zed')).toBe(false)
    expect(matches('José', '')).toBe(true)
    expect(matches('', '')).toBe(true)
  })
})
