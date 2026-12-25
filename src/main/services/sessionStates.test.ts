import { describe, expect, it } from 'vitest'
import type { Platform } from '@shared/types'
import type { LeasedAdapter, RequestLease } from './adapters/RequestLease'
import { SessionStates, type SessionState } from './sessionStates'

interface Counted extends SessionState {
  count: number
}

/** One signed-in session at a time, each with its own generation. */
class FakeAdapter implements LeasedAdapter {
  readonly platform = 'vrchat' as const
  private generation: number | null = 1

  signOut(): void {
    this.generation = null
  }

  signIn(generation: number): void {
    this.generation = generation
  }

  captureLease(): RequestLease | null {
    const generation = this.generation
    if (generation === null) return null
    return {
      generation,
      signal: new AbortController().signal,
      isCurrent: () => this.generation === generation
    }
  }
}

function setup(): { adapter: FakeAdapter; sessions: SessionStates<FakeAdapter, Counted> } {
  const adapter = new FakeAdapter()
  return {
    adapter,
    sessions: new SessionStates(new Map<Platform, FakeAdapter>([['vrchat', adapter]]), (lease) => ({
      lease,
      count: 0
    }))
  }
}

describe('SessionStates', () => {
  it('keeps one state for as long as the session lasts', () => {
    const { adapter, sessions } = setup()
    const first = sessions.open('vrchat')!
    expect(first.adapter).toBe(adapter)
    first.state.count = 3
    expect(sessions.open('vrchat')!.state).toBe(first.state)
    expect(sessions.holds('vrchat', first.state)).toBe(true)
  })

  it('starts empty for a new sign-in', () => {
    const { adapter, sessions } = setup()
    const { state } = sessions.open('vrchat')!
    state.count = 3
    adapter.signIn(2)
    expect(sessions.holds('vrchat', state)).toBe(false)
    expect(sessions.open('vrchat')!.state.count).toBe(0)
  })

  it('forgets the state at a sign-out, even when the same session number returns', () => {
    const { adapter, sessions } = setup()
    const { state } = sessions.open('vrchat')!
    adapter.signOut()
    expect(sessions.holds('vrchat', state)).toBe(false)
    expect(sessions.open('vrchat')).toBeNull()
    adapter.signIn(1)
    expect(sessions.open('vrchat')!.state).not.toBe(state)
  })

  it('starts empty after a clear and answers nothing for a platform without an adapter', () => {
    const { sessions } = setup()
    const { state } = sessions.open('vrchat')!
    sessions.clear('vrchat')
    expect(sessions.holds('vrchat', state)).toBe(false)
    expect(sessions.open('vrchat')!.state).not.toBe(state)
    expect(sessions.open('chilloutvr')).toBeNull()
  })
})
