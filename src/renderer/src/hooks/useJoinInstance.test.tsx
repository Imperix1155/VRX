// @vitest-environment jsdom
/** The one Join flow behind every Join button. Its dialog: JoinConfirmDialog.test.tsx. */
import { act, cleanup, renderHook } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { ExploreRoom, ExploreWorld } from '@shared/explore'
import type { InstanceActionResult } from '@shared/ipc'
import type { JoinableFriend } from '@shared/joinability'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import type { Friend, InstanceInfo } from '@shared/types'
import i18n from '../i18n'
import { appStatusQueryKey } from '../queries/appStatus'
import { friendsQueryKey } from '../queries/friends'
import { useSettingsStore } from '../stores/settings'
import { clientWrapper, newClient } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import {
  INVITE_JOIN_TEXT,
  JOIN_FAILURE_MS,
  JOIN_TEXT,
  ROOM_JOIN_TEXT,
  STALE_JOIN_REREAD_MIN_MS,
  invalidatePending,
  useJoinInstance
} from './useJoinInstance'

const pug: InstanceInfo = {
  worldId: 'wrld_pug',
  instanceId: '12345~public',
  worldName: 'The Great Pug',
  thumbnailUrl: null,
  type: 'public',
  openness: 'public',
  isGroup: false,
  groupName: null,
  groupId: null,
  groupImageUrl: null,
  region: 'us',
  userCount: 14
}
const alex: JoinableFriend = {
  platformUserId: 'usr_alex',
  platform: 'vrchat',
  displayName: 'Alex',
  avatarUrl: null,
  presence: { state: 'in-game' },
  status: 'online',
  statusDescription: null,
  instance: pug,
  trustRank: null
}
const bea: JoinableFriend = { ...alex, platformUserId: 'usr_bea', displayName: 'Bea' }
const mika: JoinableFriend = {
  ...alex,
  platform: 'chilloutvr',
  presence: { state: 'in-game' },
  status: null,
  statusDescription: null,
  trustRank: null
}
const world = { platform: 'vrchat', worldId: 'wrld_1', name: 'World' } as ExploreWorld
const room = {
  roomId: 'room',
  action: { state: 'available', selectionRef: 'room-ref' }
} as ExploreRoom

let client: QueryClient
let joinInstance: Mock
let joinInvite: Mock
let joinExploreRoom: Mock

const settings = (changed: Partial<Settings>): void =>
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ...changed }, unsaved: null })

/** One page's Join buttons. */
const page = (): { current: ReturnType<typeof useJoinInstance> } =>
  renderHook(() => useJoinInstance(), { wrapper: clientWrapper(client) }).result

/** Holds main's answer to the next Join. */
function held(bridge = joinInstance): (answer: InstanceActionResult | Error) => Promise<void> {
  let settle!: (answer: InstanceActionResult | Error) => void
  bridge.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        settle = (answer) => (answer instanceof Error ? reject(answer) : resolve(answer))
      })
  )
  return (answer) => act(async () => settle(answer))
}

beforeEach(() => {
  joinInstance = vi.fn().mockResolvedValue({ ok: true, handoff: 'launch' })
  joinInvite = vi.fn().mockResolvedValue({ ok: true, handoff: 'launch' })
  joinExploreRoom = vi.fn().mockResolvedValue({ ok: true, handoff: 'launch' })
  window.vrx = stubBridge({ joinInstance, joinInvite, joinExploreRoom })
  settings({ confirmJoin: false })
  client = newClient()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  invalidatePending()
})

describe('one Join at a time', () => {
  it('holds every other Join button until main has answered', async () => {
    const answer = held()
    const row = page()
    const details = page()
    act(() => void row.current.join(alex))
    expect(row.current.isJoining).toBe(true)
    expect(details.current.isJoining).toBe(true)
    await act(() => details.current.join(bea))
    await act(() => details.current.joinExplore(world, room))
    expect(joinInstance).toHaveBeenCalledOnce()
    expect(joinExploreRoom).not.toHaveBeenCalled()

    await answer({ ok: true })
    expect(details.current.isJoining).toBe(false)
    await act(() => details.current.join(bea))
    expect(joinInstance).toHaveBeenCalledTimes(2)
  })

  it('sends who or what to join, and nothing more', async () => {
    settings({ confirmJoin: false, joinMode: 'vr' })
    const { current } = page()
    await act(() => current.join(mika))
    expect(joinInstance).toHaveBeenCalledExactlyOnceWith({
      platform: 'chilloutvr',
      friendId: 'usr_alex',
      mode: 'vr',
      expectedTarget: { worldId: 'wrld_pug', instanceId: '12345~public' }
    })
    await act(() => current.joinExplore(world, room))
    expect(joinExploreRoom).toHaveBeenCalledExactlyOnceWith({
      platform: 'vrchat',
      selectionRef: 'room-ref',
      mode: 'desktop'
    })
    await act(() =>
      current.joinInvite({ platform: 'chilloutvr', id: 'invite:1', worldName: 'Hub' }, 'Mika')
    )
    expect(joinInvite).toHaveBeenCalledExactlyOnceWith({
      platform: 'chilloutvr',
      id: 'invite:1',
      mode: 'vr'
    })
  })

  it('sends nothing while joining is turned off, and says why', async () => {
    settings({ allowJoinInstances: false })
    const buttons = page()
    await act(() => buttons.current.join(alex))
    expect(buttons.current.pendingConfirm).toBeNull()
    expect(buttons.current.joinFailureFor(alex)).toBe('joining-disabled')
    expect(joinInstance).not.toHaveBeenCalled()
  })
})

describe('the line about how it went', () => {
  const wait = (ms: number): Promise<void> =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('belongs to the one who was joined, and goes after a while without another try', async () => {
    joinInstance.mockResolvedValue({ ok: false, reason: 'cooldown' })
    const buttons = page()
    await act(() => buttons.current.join(alex))
    expect(buttons.current.joinFailureFor(alex)).toBe('cooldown')
    expect(buttons.current.joinFailureFor(bea, alex)).toBe('cooldown')
    expect(buttons.current.joinFailureFor(bea)).toBeNull()
    // The same id on the other platform is someone else.
    expect(buttons.current.joinFailureFor(mika)).toBeNull()

    await wait(JOIN_FAILURE_MS - 1)
    expect(buttons.current.joinFailureFor(alex)).toBe('cooldown')
    await wait(1)
    expect(buttons.current.joinFailureFor(alex)).toBeNull()
    expect(joinInstance).toHaveBeenCalledOnce()
  })

  it('is kept apart for rooms and invites too', async () => {
    joinExploreRoom.mockResolvedValue({ ok: false, reason: 'stale' })
    joinInvite.mockResolvedValue({ ok: false, reason: 'stale' })
    const buttons = page()
    await act(() => buttons.current.joinExplore(world, room))
    expect(buttons.current.joinExploreFailureFor(world, room)).toBe('stale')
    expect(buttons.current.joinExploreFailureFor(world, { ...room, roomId: 'other' })).toBeNull()

    const invite = { platform: 'vrchat', id: 'invite:1', worldName: null } as const
    await act(() => buttons.current.joinInvite(invite, 'Alex'))
    expect(buttons.current.joinInviteFailureFor(invite)).toBe('stale')
    expect(buttons.current.joinExploreFailureFor(world, room)).toBeNull()
  })

  it('goes at the next try, whose own line gets its full time', async () => {
    joinInstance.mockResolvedValueOnce({ ok: false, reason: 'cooldown' })
    const buttons = page()
    await act(() => buttons.current.join(alex))
    await wait(JOIN_FAILURE_MS - 1_000)

    const answer = held()
    act(() => void buttons.current.join(alex))
    expect(buttons.current.joinFailureFor(alex)).toBeNull()
    await answer(new Error('no answer'))
    expect(buttons.current.joinFailureFor(alex)).toBe('unknown')
    await wait(JOIN_FAILURE_MS - 1)
    expect(buttons.current.joinFailureFor(alex)).toBe('unknown')
  })

  it.each(['in-game', 'invite'] as const)(
    'notes a Join that reached a game that was open (%s), for a little less long',
    async (handoff) => {
      joinInstance.mockResolvedValueOnce({ ok: true, handoff })
      const buttons = page()
      await act(() => buttons.current.join(alex))
      expect(buttons.current.joinFailureFor(alex)).toBe(handoff)
      await wait(8_000)
      expect(buttons.current.joinFailureFor(alex)).toBeNull()
    }
  )

  it('says nothing about a game that was started', async () => {
    const buttons = page()
    await act(() => buttons.current.join(alex))
    expect(buttons.current.joinFailureFor(alex)).toBeNull()
  })

  it('blames nothing that has nothing to do with it', () => {
    expect(i18n.t(JOIN_TEXT['launch-failed'])).toBe(
      "Couldn't start the game. Check that it is installed."
    )
    expect(i18n.t(JOIN_TEXT['unknown-friend'])).toBe(
      'No longer joinable — they may have moved or gone offline'
    )
    expect(INVITE_JOIN_TEXT.stale).toBe('inbox.join.gone')
    expect(ROOM_JOIN_TEXT.stale).toBe('explore.joinFailed')
    expect(ROOM_JOIN_TEXT.cooldown).toBe(JOIN_TEXT.cooldown)
  })
})

describe('an account that goes', () => {
  it.each([{ ok: true, handoff: 'invite' }, { ok: false, reason: 'cooldown' }, new Error('gone')])(
    'takes its Join with it: a late answer changes nothing (%s)',
    async (late) => {
      const answerOld = held()
      const buttons = page()
      act(() => void buttons.current.join(alex))
      act(() => invalidatePending('chilloutvr'))
      expect(buttons.current.isJoining).toBe(true)
      act(() => invalidatePending('vrchat'))
      expect(buttons.current.isJoining).toBe(false)

      const answerNew = held()
      act(() => void buttons.current.join(mika))
      await answerOld(late as InstanceActionResult | Error)
      expect(buttons.current.isJoining).toBe(true)
      expect(buttons.current.joinFailureFor(alex)).toBeNull()
      await answerNew({ ok: true })
      expect(buttons.current.isJoining).toBe(false)
    }
  )

  it('takes its own line, not the other platform’s', async () => {
    joinInstance.mockResolvedValue({ ok: false, reason: 'cooldown' })
    const buttons = page()
    await act(() => buttons.current.join(alex))
    act(() => invalidatePending('chilloutvr'))
    expect(buttons.current.joinFailureFor(alex)).toBe('cooldown')
    act(() => invalidatePending('vrchat'))
    expect(buttons.current.joinFailureFor(alex)).toBeNull()
  })
})

describe('a friends list that is behind', () => {
  let read: Mock
  beforeEach(() => {
    read = vi.spyOn(client, 'refetchQueries').mockResolvedValue(undefined)
  })
  const friendsAre = (...friends: Friend[]): void =>
    void client.setQueryData(friendsQueryKey('vrchat'), friends)

  it('is read once when main knows of a move it does not show', async () => {
    friendsAre(alex)
    joinInstance.mockResolvedValue({ ok: false, reason: 'target-changed' })
    const buttons = page()
    await act(() => buttons.current.join(alex))
    expect(buttons.current.joinFailureFor(alex)).toBe('target-changed')
    expect(read).toHaveBeenCalledExactlyOnceWith(
      { queryKey: friendsQueryKey('vrchat') },
      { cancelRefetch: false }
    )
  })

  it.each([
    ['the move', { ...alex, instance: { ...pug, instanceId: '99~public' } }],
    ['that they left', { ...alex, instance: null }]
  ])('is not read when it shows %s already', async (_, now) => {
    joinInstance.mockImplementation(async () => {
      friendsAre(now)
      return { ok: false, reason: 'target-changed' }
    })
    friendsAre(alex)
    const { current } = page()
    await act(() => current.join(alex))
    expect(read).not.toHaveBeenCalled()
  })

  it('is read for a Join main calls stale while the connection is live, and rarely', async () => {
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(1_000)
    joinInstance.mockResolvedValue({ ok: false, reason: 'stale' })
    joinInvite.mockResolvedValue({ ok: false, reason: 'stale' })
    const { current } = page()
    await act(() => current.join(mika))
    client.setQueryData(appStatusQueryKey, { vrchat: 'live', chilloutvr: 'down' })
    await act(() => current.join(mika))
    // A read can settle nothing while the connection is down, and for an
    // invite the word means that it is gone.
    await act(() =>
      current.joinInvite({ platform: 'vrchat', id: 'invite:1', worldName: null }, 'Alex')
    )
    expect(read).not.toHaveBeenCalled()

    client.setQueryData(appStatusQueryKey, { vrchat: 'down', chilloutvr: 'live' })
    await act(() => current.join(mika))
    await act(() => current.join(mika))
    expect(read).toHaveBeenCalledExactlyOnceWith(
      { queryKey: friendsQueryKey('chilloutvr') },
      { cancelRefetch: false }
    )
    await vi.advanceTimersByTimeAsync(STALE_JOIN_REREAD_MIN_MS)
    await act(() => current.join(mika))
    expect(read).toHaveBeenCalledTimes(2)
  })
})
