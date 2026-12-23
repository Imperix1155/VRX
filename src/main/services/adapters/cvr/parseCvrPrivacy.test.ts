import { describe, expect, it } from 'vitest'
import { parseCvrPrivacy } from './parseCvrPrivacy'

const UNKNOWN_RESTRICTED = {
  type: 'owner-must-invite',
  openness: 'invite',
  isGroup: false,
  opennessUnknown: true
}

/**
 * ChilloutVR InstancePrivacy from CVRX `PrivacyLevel` in `client/frontend.js`
 * (0 Public through 7 GroupPublic). `server/api_cvr_http.js` lists 0 through 6.
 * Number and string forms of the same value must agree.
 */
const CVR_PRIVACY_CASES = [
  { number: 0, strings: ['Public'], type: 'public', openness: 'public', isGroup: false },
  {
    number: 1,
    strings: ['FriendsOfFriends'],
    type: 'friends-of-friends',
    openness: 'friends-plus',
    isGroup: false
  },
  { number: 2, strings: ['Friends'], type: 'friends', openness: 'friends', isGroup: false },
  {
    number: 3,
    strings: ['Group', 'GroupsOnly'],
    type: 'members-only',
    openness: 'invite',
    isGroup: true
  },
  {
    number: 4,
    strings: ['EveryoneCanInvite'],
    type: 'everyone-can-invite',
    openness: 'invite-plus',
    isGroup: false
  },
  {
    number: 5,
    strings: ['OwnerMustInvite'],
    type: 'owner-must-invite',
    openness: 'invite',
    isGroup: false
  },
  {
    number: 6,
    strings: ['GroupPlus', 'GroupsPlus'],
    type: 'friends-of-members',
    openness: 'friends-plus',
    isGroup: true
  },
  {
    number: 7,
    strings: ['GroupPublic', 'GroupsPublic'],
    type: 'group-public',
    openness: 'public',
    isGroup: true
  }
] as const

describe('parseCvrPrivacy (VRX-147)', () => {
  it.each(CVR_PRIVACY_CASES)(
    'maps ChilloutVR privacy $number and its wire strings to $type',
    ({ number, strings, type, openness, isGroup }) => {
      const expected = { type, openness, isGroup }
      expect(parseCvrPrivacy(number)).toEqual(expected)
      expect(parseCvrPrivacy(number)).not.toHaveProperty('opennessUnknown')
      for (const wire of strings) {
        expect(parseCvrPrivacy(wire)).toEqual(expected)
        expect(parseCvrPrivacy(wire)).not.toHaveProperty('opennessUnknown')
      }
    }
  )

  it('is case- and punctuation-insensitive (wire casing drift)', () => {
    expect(parseCvrPrivacy('friends_of_friends').type).toBe('friends-of-friends')
    expect(parseCvrPrivacy('PUBLIC').type).toBe('public')
    expect(parseCvrPrivacy('group-public').type).toBe('group-public')
  })

  it('keeps digits significant — "Friends2" must NOT alias to friends (no access overstatement)', () => {
    expect(parseCvrPrivacy('Friends2')).toEqual(UNKNOWN_RESTRICTED)
  })

  it('degrades unknown/missing values to the MOST RESTRICTIVE access (api-volatility convention)', () => {
    expect(parseCvrPrivacy('SomeFutureValue')).toEqual(UNKNOWN_RESTRICTED)
    expect(parseCvrPrivacy(null)).toEqual(UNKNOWN_RESTRICTED)
    expect(parseCvrPrivacy(undefined)).toEqual(UNKNOWN_RESTRICTED)
  })

  it('"constructor" survives normalization but is a PROTOTYPE key, not a wire value — degrade + flag', () => {
    expect(parseCvrPrivacy('constructor')).toEqual(UNKNOWN_RESTRICTED)
  })

  it('degrades an unknown integer to the MOST RESTRICTIVE access and tags it unknown', () => {
    expect(parseCvrPrivacy(99)).toEqual(UNKNOWN_RESTRICTED)
    expect(parseCvrPrivacy(-1)).toEqual(UNKNOWN_RESTRICTED)
    expect(parseCvrPrivacy(8)).toEqual(UNKNOWN_RESTRICTED)
  })
})
