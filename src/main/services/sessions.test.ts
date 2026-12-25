import { describe, expect, it } from 'vitest'
import { FakeSession } from './adapters/__testutils__/fakeSession'
import { Sessions } from './sessions'

function setup(): { adapter: FakeSession; sessions: Sessions<FakeSession, { count: number }> } {
  return { adapter: new FakeSession(), sessions: new Sessions(() => ({ count: 0 })) }
}

describe('Sessions', () => {
  it('is one session, with what it remembers, for as long as the sign-in lasts', () => {
    const { adapter, sessions } = setup()
    const first = sessions.open(adapter)!
    expect(first).toMatchObject({ adapter, lease: { generation: 1 }, count: 0 })
    first.count = 3
    expect(sessions.open(adapter)).toBe(first)
  })

  it('starts empty for a new sign-in', () => {
    const { adapter, sessions } = setup()
    sessions.open(adapter)!.count = 3
    adapter.generation = 2
    expect(sessions.open(adapter)).toMatchObject({ lease: { generation: 2 }, count: 0 })
  })

  it('forgets at a sign-out, even when the same session number returns', () => {
    const { adapter, sessions } = setup()
    sessions.open(adapter)!.count = 3
    adapter.signedIn = false
    expect(sessions.open(adapter)).toBeNull()
    adapter.signedIn = true
    expect(sessions.open(adapter)!.count).toBe(0)
  })

  it('starts empty after a clear, and keeps the platforms apart', () => {
    const { adapter, sessions } = setup()
    const other = new FakeSession('chilloutvr')
    sessions.open(adapter)!.count = 3
    sessions.open(other)!.count = 4
    sessions.clear('vrchat')
    expect(sessions.open(adapter)!.count).toBe(0)
    expect(sessions.open(other)!.count).toBe(4)
  })
})
