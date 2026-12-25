// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Friend, PresenceState } from '@shared/types'
import { fullFriend, linkedPerson, withPresence } from '../test-utils/friendFixture'
import { projectLinkedFriends, type LinkedRow } from '../utils/projectLinkedFriends'
import { useStableLinkedRows } from './useStableLinkedRows'

const vrc = fullFriend('Violet', 'vrchat')
const cvr = fullFriend('Coral', 'chilloutvr')
const anna = withPresence(fullFriend('Anna', 'vrchat'), 'in-game')
const zoe = withPresence(fullFriend('Zoe', 'vrchat'), 'active')
const WHOLE = 'person:pair'
const ON_VRCHAT = 'person:pair:vrchat:usr_violet'
const ON_CHILLOUTVR = 'person:pair:chilloutvr:usr_coral'

/** Anna in game, Zoe online, and between them the linked person in these states. */
function rowsFor(
  onVrchat: PresenceState | null,
  onChilloutvr: PresenceState | null,
  { search = '', customName = null as string | null, others = [anna, zoe] } = {}
): LinkedRow[] {
  const friends: Friend[] = [...others]
  if (onVrchat) friends.push(withPresence(vrc, onVrchat))
  if (onChilloutvr) friends.push(withPresence(cvr, onChilloutvr))
  const people = [linkedPerson(vrc, cvr, { customName })]
  return projectLinkedFriends({ friends, people, filter: 'all', search })
}

type Input = { rows: LinkedRow[]; heldKey?: string | null; search?: string }

function show(first: Input): {
  now: () => string[]
  row: (key: string) => LinkedRow | undefined
  shown: () => LinkedRow[]
  next: (input: Input) => void
} {
  const hook = renderHook(
    ({ rows, heldKey = null, search }: Input) => useStableLinkedRows(rows, heldKey, search),
    { initialProps: first }
  )
  const shown = (): LinkedRow[] => hook.result.current
  return {
    shown,
    now: () => shown().map(({ key, section }) => `${key} ${section}`),
    row: (key) => shown().find((row) => row.key === key),
    next: (input) => hook.rerender({ ...first, ...input })
  }
}

const ANNA = 'vrchat:usr_anna in-game'
const ZOE = 'vrchat:usr_zoe online'

afterEach(() => vi.useRealTimers())

describe('useStableLinkedRows', () => {
  it('hands on the very rows it got while nothing is held, or nothing moves', () => {
    const rows = rowsFor('active', 'offline')
    const list = show({ rows })
    expect(list.shown()).toBe(rows)
    list.next({ rows, heldKey: WHOLE })
    expect(list.shown()).toBe(rows)
    const same = rowsFor('active', 'offline', { customName: 'Xena' })
    list.next({ rows: same, heldKey: WHOLE })
    expect(list.shown()).toBe(same)
  })

  it('keeps the held row in its place and group, with what is new about the person', () => {
    const list = show({ rows: rowsFor('active', 'offline'), heldKey: WHOLE })
    expect(list.now()).toEqual([ANNA, `${WHOLE} online`, ZOE])
    list.next({ rows: rowsFor('in-game', 'offline') })
    expect(list.now()).toEqual([ANNA, `${WHOLE} online`, ZOE])
    expect(list.row(WHOLE)?.header.presence.state).toBe('in-game')
  })

  it('keeps it there when others come and go above it', () => {
    const list = show({ rows: rowsFor('active', 'offline'), heldKey: WHOLE })
    const bea = withPresence(fullFriend('Bea', 'vrchat'), 'in-game')
    list.next({ rows: rowsFor('active', 'offline', { others: [anna, bea, zoe] }) })
    expect(list.now()).toEqual([ANNA, `${WHOLE} online`, 'vrchat:usr_bea in-game', ZOE])
    list.next({ rows: rowsFor('active', 'offline', { others: [] }) })
    expect(list.now()).toEqual([`${WHOLE} online`])
  })

  it('stays one row while the person’s accounts part', () => {
    const list = show({ rows: rowsFor('in-game', 'in-game'), heldKey: WHOLE })
    list.next({ rows: rowsFor('active', 'in-game') })
    expect(list.now()).toEqual([ANNA, `${WHOLE} in-game`, ZOE])
    expect(list.row(WHOLE)?.accounts.map(({ platform }) => platform)).toEqual([
      'vrchat',
      'chilloutvr'
    ])
  })

  it('stays one account’s row while the person’s accounts become one', () => {
    const list = show({ rows: rowsFor('active', 'in-game'), heldKey: ON_VRCHAT })
    expect(list.now()).toEqual([ANNA, `${ON_CHILLOUTVR} in-game`, `${ON_VRCHAT} online`, ZOE])
    list.next({ rows: rowsFor('in-game', 'in-game') })
    expect(list.now()).toEqual([ANNA, ZOE, `${ON_VRCHAT} online`])
    expect(list.row(ON_VRCHAT)).toMatchObject({ name: 'Violet', combined: false })
  })

  it('leaves the row of the person’s other account to move', () => {
    const list = show({ rows: rowsFor('active', 'in-game'), heldKey: ON_VRCHAT })
    list.next({ rows: rowsFor('in-game', 'active') })
    expect(list.now()).toEqual([ANNA, `${ON_CHILLOUTVR} online`, `${ON_VRCHAT} online`, ZOE])
  })

  it('lets go at once of a person who is no longer listed or linked', () => {
    const list = show({ rows: rowsFor('active', 'offline'), heldKey: WHOLE })
    const gone = rowsFor(null, null)
    list.next({ rows: gone })
    expect(list.shown()).toBe(gone)

    const alone = show({ rows: rowsFor('active', 'in-game'), heldKey: ON_VRCHAT })
    const left = rowsFor(null, 'in-game')
    alone.next({ rows: left })
    expect(alone.shown()).toBe(left)
  })

  it('names what the search found also on a row that is held in its old shape', () => {
    const search = 'vio'
    const parted = {
      rows: rowsFor('active', 'in-game', { search }),
      heldKey: ON_CHILLOUTVR,
      search
    }
    const list = show(parted)
    expect(list.row(ON_CHILLOUTVR)?.matchedName).toBe('Violet')
    list.next({ rows: rowsFor('in-game', 'in-game', { search }) })
    expect(list.row(ON_CHILLOUTVR)).toMatchObject({ name: 'Coral', matchedName: 'Violet' })
    list.next({ rows: rowsFor('in-game', 'in-game', { search: 'cor' }), search: 'cor' })
    expect(list.row(ON_CHILLOUTVR)?.matchedName).toBeUndefined()

    const whole = { customName: 'Xena', search }
    const other = show({ rows: rowsFor('in-game', 'in-game', whole), heldKey: WHOLE, search })
    other.next({ rows: rowsFor('active', 'in-game', whole) })
    expect(other.row(WHOLE)).toMatchObject({ name: 'Xena', matchedName: 'Violet' })
  })

  it('lets go five seconds after the row would have moved, whatever comes meanwhile', () => {
    vi.useFakeTimers()
    const list = show({ rows: rowsFor('active', 'offline'), heldKey: WHOLE })
    act(() => void vi.advanceTimersByTime(60_000))
    list.next({ rows: rowsFor('in-game', 'offline') })
    act(() => void vi.advanceTimersByTime(4_000))
    const latest = rowsFor('offline', 'offline')
    list.next({ rows: latest })
    act(() => void vi.advanceTimersByTime(999))
    expect(list.now()).toEqual([ANNA, `${WHOLE} online`, ZOE])
    act(() => void vi.advanceTimersByTime(1))
    expect(list.shown()).toBe(latest)
    // Not held again under the same pointer.
    const later = rowsFor('active', 'offline')
    list.next({ rows: later })
    expect(list.shown()).toBe(later)
  })

  it('lets go when the pointer leaves, and holds the next row for its own five seconds', () => {
    vi.useFakeTimers()
    const list = show({ rows: rowsFor('active', 'in-game'), heldKey: ON_VRCHAT })
    const moved = rowsFor('in-game', 'active')
    list.next({ rows: moved })
    act(() => void vi.advanceTimersByTime(4_000))
    list.next({ rows: moved, heldKey: null })
    expect(list.shown()).toBe(moved)
    list.next({ rows: moved, heldKey: ON_CHILLOUTVR })
    list.next({ rows: rowsFor('in-game', 'offline'), heldKey: ON_CHILLOUTVR })
    act(() => void vi.advanceTimersByTime(4_999))
    expect(list.row(ON_CHILLOUTVR)?.section).toBe('online')
    act(() => void vi.advanceTimersByTime(1))
    expect(list.row(ON_CHILLOUTVR)).toBeUndefined()
  })
})
