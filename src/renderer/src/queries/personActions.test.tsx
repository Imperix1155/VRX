// @vitest-environment jsdom
/**
 * One press is one call to main: nothing is sent again by itself, a second
 * press waits for the first, and what came of it stays with the account that
 * pressed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import type { BlockedResult } from '@shared/community'
import type { PersonActionResult } from '@shared/personActions'
import { clientWrapper, newClient, setAuth } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import { useBlocked } from './community'
import { usePersonAction, type PersonActionState } from './personActions'

const ADA = 'usr_5a3c1e2d-0000-4000-8000-000000000001'
const getBlocked = vi.fn<() => Promise<BlockedResult>>()
const personAction = vi.fn<() => Promise<PersonActionResult>>()
let client: QueryClient

beforeEach(() => {
  client = newClient()
  getBlocked.mockResolvedValue({ ok: true, blocked: false })
  personAction.mockResolvedValue({ ok: true })
  window.vrx = stubBridge({ getBlocked, personAction })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

function setup(): { state: () => PersonActionState; unmount: () => void } {
  const { result, unmount } = renderHook(() => usePersonAction('vrchat', ADA), {
    wrapper: clientWrapper(client)
  })
  return { state: () => result.current, unmount }
}

describe('usePersonAction', () => {
  it('sends one press, and drops others until it is answered', async () => {
    const { promise, resolve: answer } = Promise.withResolvers<PersonActionResult>()
    personAction.mockReturnValueOnce(promise)
    const { state } = setup()
    const then = vi.fn()
    act(() => state().send('accept', then))
    await waitFor(() => expect(state().sending).toBe('accept'))
    act(() => state().send('decline'))
    expect(then).not.toHaveBeenCalled()

    act(() => answer({ ok: true }))
    await waitFor(() => expect(state().done).toBe('accept'))
    expect(state()).toMatchObject({ sending: null, failure: null })
    expect(then).toHaveBeenCalledTimes(1)
    expect(personAction).toHaveBeenCalledExactlyOnceWith({
      platform: 'vrchat',
      userId: ADA,
      action: 'accept'
    })
  })

  it.each([
    ['what main says', () => Promise.resolve({ ok: false, reason: 'busy' } as const), 'busy'],
    ['a call that failed', () => Promise.reject(new Error('ipc')), 'failed']
  ])(
    'names %s, sends nothing by itself, and lets the user press again',
    async (_, says, reason) => {
      personAction.mockImplementationOnce(says)
      const { state } = setup()
      const then = vi.fn()
      act(() => state().send('add', then))
      await waitFor(() => expect(state().failure).toBe(reason))
      expect(state()).toMatchObject({ sending: null, done: null })
      expect(then).not.toHaveBeenCalled()
      expect(personAction).toHaveBeenCalledTimes(1)

      act(() => state().send('add', then))
      await waitFor(() => expect(state()).toMatchObject({ done: 'add', failure: null }))
      expect(then).toHaveBeenCalledTimes(1)
    }
  )

  it('tells nobody who has left the screen', async () => {
    const { promise, resolve: answer } = Promise.withResolvers<PersonActionResult>()
    personAction.mockReturnValueOnce(promise)
    const { state, unmount } = setup()
    const then = vi.fn()
    act(() => state().send('unfriend', then))
    await waitFor(() => expect(personAction).toHaveBeenCalledTimes(1))
    unmount()
    await act(async () => answer({ ok: true }))
    expect(client.isMutating()).toBe(0)
    expect(then).not.toHaveBeenCalled()
  })

  it('shows nothing of it under another account', async () => {
    const { state } = setup()
    act(() => state().send('add'))
    await waitFor(() => expect(state().done).toBe('add'))
    act(() => setAuth(client, 'vrchat', 'authenticated', 'someone-else'))
    await waitFor(() => expect(state().done).toBeNull())
  })

  it('knows who is blocked after a Block, whatever an older check still says', async () => {
    const { promise, resolve: checked } = Promise.withResolvers<BlockedResult>()
    getBlocked.mockReturnValueOnce(promise)
    const { result } = renderHook(
      () => ({ blocked: useBlocked('vrchat', ADA, true).data, ...usePersonAction('vrchat', ADA) }),
      { wrapper: clientWrapper(client) }
    )
    await waitFor(() => expect(getBlocked).toHaveBeenCalledTimes(1))
    act(() => result.current.send('block'))
    await waitFor(() => expect(result.current.blocked).toEqual({ ok: true, blocked: true }))
    await act(async () => checked({ ok: true, blocked: false }))
    expect(result.current.blocked).toEqual({ ok: true, blocked: true })

    act(() => result.current.send('unblock'))
    await waitFor(() => expect(result.current.blocked).toEqual({ ok: true, blocked: false }))
    // Nothing else says anything about it.
    act(() => result.current.send('unfriend'))
    await waitFor(() => expect(result.current.done).toBe('unfriend'))
    expect(result.current.blocked).toEqual({ ok: true, blocked: false })
    expect(getBlocked).toHaveBeenCalledTimes(1)
  })

  it('leaves the saved answer alone when a Block was refused', async () => {
    personAction.mockResolvedValueOnce({ ok: false, reason: 'refused' })
    const { result } = renderHook(
      () => ({ blocked: useBlocked('vrchat', ADA, true).data, ...usePersonAction('vrchat', ADA) }),
      { wrapper: clientWrapper(client) }
    )
    await waitFor(() => expect(result.current.blocked).toEqual({ ok: true, blocked: false }))
    act(() => result.current.send('block'))
    await waitFor(() => expect(result.current.failure).toBe('refused'))
    expect(result.current.blocked).toEqual({ ok: true, blocked: false })
  })
})
