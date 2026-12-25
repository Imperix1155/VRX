import { describe, expect, it } from 'vitest'
import {
  cvrUserId,
  isAvatarId,
  isCvrInstanceId,
  isGroupId,
  isUserId,
  isWorldId,
  vrcLocation
} from './platformIds'

const GUID = '0f8fad5b-d9cb-469f-a165-70867728950e'

describe.each([
  ['isWorldId', isWorldId, 'wrld'],
  ['isAvatarId', isAvatarId, 'avtr'],
  ['isGroupId', isGroupId, 'grp'],
  ['isUserId', isUserId, 'usr']
] as const)('%s', (_name, check, prefix) => {
  it('takes the prefixed GUID on VRChat and the bare one on ChilloutVR, in any case', () => {
    expect(check('vrchat', `${prefix}_${GUID}`)).toBe(true)
    expect(check('vrchat', `${prefix}_${GUID.toUpperCase()}`)).toBe(true)
    expect(check('chilloutvr', GUID)).toBe(true)
    expect(check('chilloutvr', GUID.toUpperCase())).toBe(true)
  })

  it.each([
    GUID,
    `other_${GUID}`,
    `${prefix}_${GUID}/../x`,
    ` ${prefix}_${GUID}`,
    `${prefix}_${GUID}\n`,
    `${prefix}_${GUID.slice(1)}`,
    '',
    null,
    7,
    [`${prefix}_${GUID}`]
  ])('refuses %j on VRChat', (value) => {
    expect(check('vrchat', value)).toBe(false)
  })

  it.each([`${prefix}_${GUID}`, `{${GUID}}`, `${GUID}\n`, `${GUID}?x=1`, GUID.slice(1), '', null])(
    'refuses %j on ChilloutVR',
    (value) => {
      expect(check('chilloutvr', value)).toBe(false)
    }
  )
})

it('takes the short id of an early VRChat account, on VRChat only', () => {
  expect(isUserId('vrchat', '8JoV9XEdpo')).toBe(true)
  expect(isUserId('chilloutvr', '8JoV9XEdpo')).toBe(false)
  expect(isUserId('vrchat', 'a/b/c/d')).toBe(false)
  expect(isUserId('vrchat', 'ab')).toBe(false)
})

describe('cvrUserId', () => {
  it('writes every form of one id the same way', () => {
    expect(cvrUserId(`  ${GUID.toUpperCase()}\n`)).toBe(GUID)
    expect(cvrUserId(GUID)).toBe(GUID)
  })

  it.each(['', '   ', 'not-a-guid', `usr_${GUID}`, GUID.replaceAll('-', '_'), 7, null, undefined])(
    'gives null for %j',
    (value) => {
      expect(cvrUserId(value)).toBeNull()
    }
  )
})

it('knows a ChilloutVR instance id', () => {
  const id = 'i+0123456789abcdef-012345-abcdef-01234567'
  expect(isCvrInstanceId(id)).toBe(true)
  for (const other of [GUID, `${id}0`, `${id}&x=1`, `${id}\n`, id.slice(2), '', null]) {
    expect(isCvrInstanceId(other)).toBe(false)
  }
})

describe('vrcLocation', () => {
  it('splits a location at its colon and keeps the tags', () => {
    expect(vrcLocation(`wrld_${GUID}:12345~private(usr_${GUID})~region(eu)`)).toEqual({
      worldId: `wrld_${GUID}`,
      instanceId: `12345~private(usr_${GUID})~region(eu)`
    })
  })

  it.each([
    '',
    'private',
    'offline:offline',
    `wrld_${GUID}`,
    `wrld_${GUID}:`,
    `wrld_${GUID}:~region(eu)`,
    `wrld_${GUID}:1:2`,
    `wrld_${GUID}:1/../../auth`,
    `wrld_${GUID}:1&next=x`,
    `wrld_${GUID}:1%2F`,
    `wrld_${GUID}:1 2`,
    `wrld_${GUID}:1\n`,
    `wrld_${GUID}:${'1'.repeat(769)}`,
    null,
    7
  ])('gives null for %j', (value) => {
    expect(vrcLocation(value)).toBeNull()
  })
})
