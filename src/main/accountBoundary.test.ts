import { describe, expect, it } from 'vitest'
import type { AdapterEvent, Platform } from '@shared/types'
import { AccountBoundary, type AccountPart } from './accountBoundary'
import { AccountSession } from './services/accountSession'

function setup(): { boundary: AccountBoundary; accountSession: AccountSession; said: string[] } {
  const accountSession = new AccountSession()
  const said: string[] = []
  const note = (what: string, platform: Platform): void => {
    const account = accountSession.resolve(platform)?.platformAccountId ?? 'nobody'
    said.push(`${what} ${platform} (${account})`)
  }
  const part = (name: string): AccountPart => ({
    clearPlatform: (platform) => note(`${name} cleared`, platform)
  })
  const boundary = new AccountBoundary({
    accountSession,
    sessionParts: [part('roster'), part('explore')],
    accountParts: [part('inbox')],
    onSignedIn: (platform) => note('signed in', platform),
    onGone: (platform) => note('gone', platform)
  })
  return { boundary, accountSession, said }
}

describe('AccountBoundary', () => {
  it('names the account before anyone asks for it', () => {
    const { boundary, said } = setup()
    boundary.identity('vrchat', 'usr_a')
    boundary.identity('vrchat', 'usr_a')
    expect(said).toEqual(['signed in vrchat (usr_a)', 'signed in vrchat (usr_a)'])
  })

  it('forgets everything about an account that went, then says so', () => {
    const { boundary, accountSession, said } = setup()
    boundary.identity('vrchat', 'usr_a')
    boundary.identity('chilloutvr', 'cvr-b')
    said.length = 0

    boundary.identity('vrchat', null)

    // Nothing answers for the account any more while the parts are cleared.
    expect(said).toEqual([
      'roster cleared vrchat (nobody)',
      'explore cleared vrchat (nobody)',
      'inbox cleared vrchat (nobody)',
      'gone vrchat (nobody)'
    ])
    expect(accountSession.resolve('chilloutvr')?.platformAccountId).toBe('cvr-b')
  })

  it('keeps the account when only its session ended', () => {
    const { boundary, accountSession, said } = setup()
    boundary.identity('vrchat', 'usr_a')
    const before = accountSession.resolve('vrchat')
    said.length = 0

    boundary.consume({ type: 'auth-invalidated', platform: 'vrchat' })

    expect(said).toEqual(['roster cleared vrchat (usr_a)', 'explore cleared vrchat (usr_a)'])
    expect(accountSession.resolve('vrchat')).toEqual(before)
  })

  it('takes nothing else for the end of a session', () => {
    const { boundary, said } = setup()
    const events: AdapterEvent[] = [
      { type: 'connection', platform: 'vrchat', health: 'down' },
      { type: 'roster-changed', platform: 'chilloutvr' }
    ]
    for (const event of events) boundary.consume(event)
    expect(said).toEqual([])
  })
})
