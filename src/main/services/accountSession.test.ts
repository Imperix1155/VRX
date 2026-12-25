import { describe, expect, it } from 'vitest'
import { AccountSession, accountKey } from './accountSession'

describe('AccountSession', () => {
  it('keeps the account signed in per platform', () => {
    const session = new AccountSession()
    expect(session.accountId('vrchat')).toBeNull()
    expect(session.accountId('chilloutvr')).toBeNull()

    session.setAccount('vrchat', 'usr_123')
    session.setAccount('chilloutvr', 'cvr_456')
    expect(session.accountId('vrchat')).toBe('usr_123')
    expect(session.accountId('chilloutvr')).toBe('cvr_456')

    session.setAccount('vrchat', null)
    expect(session.accountId('vrchat')).toBeNull()
    expect(session.accountId('chilloutvr')).toBe('cvr_456')
  })

  it('knows only the account that is signed in right now', () => {
    const session = new AccountSession()
    const first = { platform: 'vrchat', accountId: 'usr_a' } as const
    expect(session.has(first)).toBe(false)

    session.setAccount('vrchat', 'usr_a')
    expect(session.has(first)).toBe(true)
    expect(session.has({ ...first, platform: 'chilloutvr' })).toBe(false)

    session.setAccount('vrchat', 'usr_b')
    expect(session.has(first)).toBe(false)
  })
})

describe('accountKey', () => {
  it('builds a platform-qualified account key', () => {
    expect(accountKey('vrchat', 'usr_123')).toBe('vrchat:usr_123')
    expect(accountKey('chilloutvr', 'cvr_456')).toBe('chilloutvr:cvr_456')
  })

  it.each(['', '   ', 'account:id', 'account.id', 'account id', 'account\nid', 'a'.repeat(129)])(
    'rejects an unsafe account id (%j)',
    (accountId) => {
      expect(() => accountKey('vrchat', accountId)).toThrow('invalid account id')
    }
  )

  it('rejects an unsafe account id before AccountSession holds it', () => {
    const session = new AccountSession()

    expect(() => session.setAccount('vrchat', 'account:id')).toThrow('invalid account id')
    expect(session.accountId('vrchat')).toBeNull()
  })
})
