// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import type { InboxItem } from '@shared/inbox'
import { cvrFriend } from '@shared/__testutils__/friends'
import { friendsQueryKey } from '../queries/friends'
import { clientWrapper, newClient } from '../test-utils/render'
import '../i18n'
import { useInboxRow } from './useInboxRow'

const NOW = Date.UTC(2026, 9, 27, 8, 0, 0)
const MINUTE = 60_000
const invite: InboxItem = {
  id: 'invite:1',
  platform: 'chilloutvr',
  kind: 'invite',
  senderId: 'kai',
  senderName: 'Kai then',
  worldName: 'Pug Lounge',
  receivedAt: NOW - 5 * MINUTE
}
let client: QueryClient

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  client = newClient()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const row = (item: InboxItem): { current: ReturnType<typeof useInboxRow> } =>
  renderHook(() => useInboxRow(item), { wrapper: clientWrapper(client) }).result

describe('useInboxRow', () => {
  it('has the name that came with it until the friends list knows better', () => {
    const result = row(invite)
    expect(result.current).toEqual({
      name: 'Kai then',
      pictureUrl: null,
      action: 'Invited you to Pug Lounge',
      age: '5 minutes ago'
    })
    const kai = cvrFriend({ platformUserId: 'kai', displayName: 'Kai', avatarUrl: 'https://a/k' })
    act(() => {
      client.setQueryData(friendsQueryKey('chilloutvr'), [kai])
      vi.advanceTimersByTime(0)
    })
    expect(result.current).toMatchObject({ name: 'Kai', pictureUrl: 'https://a/k' })
  })

  it('calls a sender without a name Someone, never a blank', () => {
    expect(row({ ...invite, senderName: null }).current.name).toBe('Someone')
  })

  it('keeps its age up to date while it shows', () => {
    const result = row({ ...invite, receivedAt: NOW })
    expect(result.current.age).toBe('Just now')
    act(() => void vi.advanceTimersByTime(2 * MINUTE))
    expect(result.current.age).toBe('2 minutes ago')
  })
})
