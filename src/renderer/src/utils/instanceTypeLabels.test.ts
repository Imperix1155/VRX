import { describe, expect, it } from 'vitest'
import { LABEL_SCHEMES } from '@shared/types'
import type { InstanceType, LabelScheme } from '@shared/types'
import { LABEL_KEYS_BY_SCHEME } from './instanceTypeLabels'

const key = (leaf: string): string => `friends.instance.type.${leaf}`

const ALL_TYPES: InstanceType[] = [
  'public',
  'friends-plus',
  'friends',
  'invite-plus',
  'invite',
  'group-public',
  'group-plus',
  'group',
  'friends-of-friends',
  'everyone-can-invite',
  'owner-must-invite',
  'friends-of-members',
  'members-only',
  'offline'
]

/** Expected i18n leaf for every type under every scheme (DESIGN.md §6). */
const EXPECTED: Record<LabelScheme, Record<InstanceType, string>> = {
  vrchat: {
    public: 'public',
    'friends-plus': 'friends-plus',
    friends: 'friends',
    'invite-plus': 'invite-plus',
    invite: 'invite',
    'group-public': 'group-public',
    'group-plus': 'group-plus',
    group: 'group',
    'friends-of-friends': 'friends-plus',
    'everyone-can-invite': 'invite-plus',
    'owner-must-invite': 'invite',
    'friends-of-members': 'group-plus',
    'members-only': 'group',
    offline: 'offline'
  },
  chilloutvr: {
    public: 'public',
    'friends-plus': 'friends-of-friends',
    friends: 'friends',
    'invite-plus': 'everyone-can-invite',
    invite: 'owner-must-invite',
    'group-public': 'group-public',
    'group-plus': 'friends-of-members',
    group: 'members-only',
    'friends-of-friends': 'friends-of-friends',
    'everyone-can-invite': 'everyone-can-invite',
    'owner-must-invite': 'owner-must-invite',
    'friends-of-members': 'friends-of-members',
    'members-only': 'members-only',
    offline: 'offline'
  },
  'platform-native': {
    public: 'public',
    'friends-plus': 'friends-plus',
    friends: 'friends',
    'invite-plus': 'invite-plus',
    invite: 'invite',
    'group-public': 'group-public',
    'group-plus': 'group-plus',
    group: 'group',
    'friends-of-friends': 'friends-of-friends',
    'everyone-can-invite': 'everyone-can-invite',
    'owner-must-invite': 'owner-must-invite',
    'friends-of-members': 'friends-of-members',
    'members-only': 'members-only',
    offline: 'offline'
  }
}

describe('LABEL_KEYS_BY_SCHEME', () => {
  it('covers every scheme', () => {
    expect(Object.keys(LABEL_KEYS_BY_SCHEME).sort()).toEqual([...LABEL_SCHEMES].sort())
  })

  it.each(LABEL_SCHEMES)('maps every instance type under the %s scheme', (scheme) => {
    expect(Object.keys(LABEL_KEYS_BY_SCHEME[scheme]).sort()).toEqual([...ALL_TYPES].sort())
    for (const type of ALL_TYPES) {
      expect(LABEL_KEYS_BY_SCHEME[scheme][type]).toBe(key(EXPECTED[scheme][type]))
    }
  })
})
