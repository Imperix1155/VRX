// @vitest-environment jsdom
/**
 * A friend's full profile must not get stuck on an answer that was only true
 * for a moment: "unknown person" while main is still loading the friends list.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { PersonProfile, ProfileResult } from '@shared/community'
import type { Platform } from '@shared/types'
import {
  PROFILE_WAIT_MS,
  PROFILE_WAIT_TRIES,
  askAgainForUnknownPeople,
  communityQueryKey,
  useProfile
} from './community'
import { newClient, clientWrapper } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'

const VRC_ID = 'usr_5a3c1e2d-0000-4000-8000-000000000001'
const CVR_ID = '5a3c1e2d-0000-4000-8000-00000000000a'

function profile(platform: Platform, userId: string): PersonProfile {
  return { platform, userId, displayName: 'Lumen' } as PersonProfile
}

const bridge = {
  getProfile: vi.fn<(req: { platform: Platform; userId: string }) => Promise<ProfileResult>>()
}

beforeEach(() => {
  window.vrx = stubBridge(bridge)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('useProfile', () => {
  it('keeps loading while main does not know the friend yet, then shows the profile', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    bridge.getProfile
      .mockResolvedValueOnce({ ok: false, reason: 'unknown-person' })
      .mockResolvedValueOnce({ ok: false, reason: 'unknown-person' })
      .mockResolvedValue({ ok: true, profile: profile('vrchat', VRC_ID) })
    const { result } = renderHook(() => useProfile('vrchat', VRC_ID), {
      wrapper: clientWrapper(newClient())
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROFILE_WAIT_MS * 2)
    })
    await waitFor(() => expect(result.current.data?.ok).toBe(true))
    expect(bridge.getProfile).toHaveBeenCalledTimes(3)
  })

  it('stops asking after a while and answers "unknown person"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    bridge.getProfile.mockResolvedValue({ ok: false, reason: 'unknown-person' })
    const { result } = renderHook(() => useProfile('vrchat', VRC_ID), {
      wrapper: clientWrapper(newClient())
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROFILE_WAIT_MS * (PROFILE_WAIT_TRIES + 3))
    })
    await waitFor(() =>
      expect(result.current.data).toEqual({ ok: false, reason: 'unknown-person' })
    )
    expect(bridge.getProfile).toHaveBeenCalledTimes(PROFILE_WAIT_TRIES)
  })

  it('asks nothing more once the profile closes during the wait', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    bridge.getProfile.mockResolvedValue({ ok: false, reason: 'unknown-person' })
    const client = newClient()
    renderHook(() => useProfile('vrchat', VRC_ID), { wrapper: clientWrapper(client) })
    await waitFor(() => expect(bridge.getProfile).toHaveBeenCalledTimes(1))
    await act(async () => {
      await client.cancelQueries()
      await vi.advanceTimersByTimeAsync(PROFILE_WAIT_MS * 3)
    })
    expect(bridge.getProfile).toHaveBeenCalledTimes(1)
  })

  it('asks again once a roster read lands after it gave up waiting', async () => {
    const client = newClient()
    const key = ['profile', 'vrchat', 'vrchat-me', VRC_ID] as const
    client.setQueryData(key, { ok: false, reason: 'unknown-person' })
    client.setQueryData(['profile', 'vrchat', 'vrchat-me', 'usr_other'], {
      ok: false,
      reason: 'unavailable'
    })
    askAgainForUnknownPeople(client, 'vrchat')
    expect(client.getQueryState(key)?.isInvalidated).toBe(true)
    expect(
      client.getQueryState(['profile', 'vrchat', 'vrchat-me', 'usr_other'])?.isInvalidated
    ).toBe(false)
  })

  it('asks again on the next open after "unknown person", but keeps a platform failure', async () => {
    const client = newClient()
    bridge.getProfile.mockResolvedValue({ ok: false, reason: 'unavailable' })
    const first = renderHook(() => useProfile('chilloutvr', CVR_ID), {
      wrapper: clientWrapper(client)
    })
    await waitFor(() => expect(first.result.current.data).toBeDefined())
    first.unmount()
    renderHook(() => useProfile('chilloutvr', CVR_ID), { wrapper: clientWrapper(client) })
    // A platform failure has its own Try again; opening again doesn't re-ask.
    expect(bridge.getProfile).toHaveBeenCalledTimes(1)

    const signedOutForNow: ProfileResult = { ok: false, reason: 'not-authenticated' }
    client.setQueryData(
      communityQueryKey('profile', 'chilloutvr', 'chilloutvr-me', CVR_ID),
      signedOutForNow
    )
    bridge.getProfile.mockResolvedValue({ ok: true, profile: profile('chilloutvr', CVR_ID) })
    const again = renderHook(() => useProfile('chilloutvr', CVR_ID), {
      wrapper: clientWrapper(client)
    })
    await waitFor(() => expect(again.result.current.data?.ok).toBe(true))
    expect(bridge.getProfile).toHaveBeenCalledTimes(2)
  })
})
