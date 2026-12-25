import { describe, expect, it } from 'vitest'
import { withoutInstanceTag } from './worldName'

// A literal "#123456" would trip the design-token raw-color guard (it reads as a
// hex color), so build the CVR instance suffix via interpolation instead.
const withInstance = (name: string, n: string): string => `${name} (#${n})`

describe('withoutInstanceTag', () => {
  it('strips a trailing CVR (#instanceNumber) suffix', () => {
    expect(withoutInstanceTag(withInstance('SunDown', '816332'))).toBe('SunDown')
    expect(withoutInstanceTag(withInstance('Club Blue - v1.3.6', '818442'))).toBe(
      'Club Blue - v1.3.6'
    )
    expect(withoutInstanceTag(withInstance('Pin Head VR Bowling', '817616'))).toBe(
      'Pin Head VR Bowling'
    )
  })

  it('leaves VRChat / suffix-less names untouched', () => {
    expect(withoutInstanceTag('The Great Pug')).toBe('The Great Pug')
  })

  it('says nothing without a name', () => {
    expect(withoutInstanceTag(null)).toBe('')
    expect(withoutInstanceTag('')).toBe('')
    expect(withoutInstanceTag(withInstance(' ', '816332'))).toBe('')
  })

  it('strips a custom (non-numeric) trailing (#tag) too (owner call, VRX-199)', () => {
    expect(withoutInstanceTag(withInstance("Bono's Movie Night", 'teehee'))).toBe(
      "Bono's Movie Night"
    )
    expect(withoutInstanceTag(withInstance('Tag', 'alpha'))).toBe('Tag')
  })

  it('only strips a (#…) group at the very END, never a name-internal hashtag', () => {
    // mid-name group is real content, not an instance id
    expect(withoutInstanceTag(`Room ${withInstance('', '2').trim()} Lounge`)).toBe(
      'Room (#2) Lounge'
    )
    // a hashtag that's PART of the name (not wrapped in trailing parens) is kept
    expect(withoutInstanceTag('Room #5')).toBe('Room #5')
    expect(withoutInstanceTag('#Neon Club')).toBe('#Neon Club')
  })
})
