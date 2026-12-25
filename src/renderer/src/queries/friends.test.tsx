// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyFriendEvent } from '@shared/friendsList'
import type { BroadcastAdapterEvent, FriendEvent, FriendsAnswer } from '@shared/ipc'
import type { Friend } from '@shared/types'
import { instanceInfo, vrcFriend } from '@shared/__testutils__/friends'
import { numbers } from '@shared/__testutils__/numbers'
import { useLiveFriendEvents } from '../hooks/useLiveFriendEvents'
import { friendsAnswer } from '../test-utils/friendFixture'
import { clientWrapper, newClient } from '../test-utils/render'
import { pushChannel, stubBridge } from '../test-utils/stubBridge'
import { friendsQueryKey, useFriend, useFriends } from './friends'

const ada = vrcFriend({ platformUserId: 'ada', displayName: 'Ada' })
const bea = vrcFriend({ platformUserId: 'bea', displayName: 'Bea' })

const inside = (friend: Friend, name: string): Friend => ({
  ...friend,
  presence: { state: 'in-game' },
  instance: instanceInfo({ worldId: `wrld_${name}`, instanceId: name, worldName: name })
})
const byId = (friends: Friend[]): Friend[] =>
  friends.toSorted((a, b) => a.platformUserId.localeCompare(b.platformUserId))
const removed = ({ platformUserId }: Friend): BroadcastAdapterEvent => ({
  type: 'friend-removed',
  platform: 'vrchat',
  platformUserId
})

/** The window, with main's answers and pushes let through by hand. */
function setup(cached?: Friend[]): {
  /** The questions main has not answered yet, oldest first. */
  asked: ((answer: FriendsAnswer) => void)[]
  answer: (answer: FriendsAnswer) => Promise<void>
  push: (revision: number, event: BroadcastAdapterEvent) => Promise<void>
  /** Has the window ask again. */
  ask: () => Promise<void>
  list: () => Friend[] | undefined
  /** How many places in the window listen for live events. */
  listeners: () => number
} {
  const asked: ((answer: FriendsAnswer) => void)[] = []
  const events = pushChannel<FriendEvent>()
  window.vrx = stubBridge({
    getFriends: vi.fn(({ platform }) => {
      expect(platform).toBe('vrchat')
      return new Promise<FriendsAnswer>((resolve) => asked.push(resolve))
    }),
    onFriendEvent: events.on
  })
  const client = newClient()
  if (cached) client.setQueryData(friendsQueryKey('vrchat'), cached)
  const { result } = renderHook(
    () => {
      useLiveFriendEvents()
      return useFriends('vrchat')
    },
    { wrapper: clientWrapper(client) }
  )
  /** Lets everything that waits on a message run, as before the next one comes. */
  const message = (send: () => unknown): Promise<void> =>
    act(async () => {
      send()
      await new Promise((resolve) => setImmediate(resolve))
    })
  return {
    asked,
    answer: (answer) => message(() => asked.shift()!(answer)),
    push: (revision, event) => message(() => events.push({ ...event, revision })),
    ask: () => message(() => void result.current.refetch()),
    list: () => client.getQueryData(friendsQueryKey('vrchat')),
    listeners: events.listeners
  }
}

afterEach(cleanup)

describe("a window's copy of main's friends list", () => {
  it('puts an event that comes before the answer on it, unless the answer has it', async () => {
    const { push, answer, list } = setup()
    await push(4, removed(ada))
    await push(6, removed(bea))
    expect(list()).toBeUndefined()
    await answer(friendsAnswer([ada, bea], { revision: 5 }))
    expect(list()).toEqual([ada])
  })

  it('listens beside the live updates only while it waits for an answer', async () => {
    const { answer, listeners } = setup()
    const whileWaiting = listeners()
    await answer(friendsAnswer([ada]))
    expect(listeners()).toBe(whileWaiting - 1)
  })

  it('does not go back to an event the answer has that comes after it', async () => {
    const { push, answer, list } = setup()
    await answer(friendsAnswer([ada, bea], { revision: 5 }))
    await push(5, removed(ada))
    expect(list()).toEqual([ada, bea])
    await push(6, removed(bea))
    expect(list()).toEqual([ada])
  })

  it('keeps someone a list left out until a whole one comes without them', async () => {
    const { ask, answer, list } = setup([ada, bea])
    await ask()
    await answer(friendsAnswer([inside(bea, 'Attic')], { isWhole: false }))
    expect(list()).toEqual([ada, inside(bea, 'Attic')])
    await ask()
    await answer(friendsAnswer([bea]))
    expect(list()).toEqual([bea])
  })

  it('keeps the row of a friend nothing changed for, so it is not drawn again', async () => {
    const { ask, answer, push, list } = setup([ada, bea])
    const [before] = list()!
    await ask()
    await answer(friendsAnswer(structuredClone([ada, inside(bea, 'Attic')])))
    await push(1, { type: 'friend-presence', platform: 'vrchat', friend: inside(bea, 'Beach') })
    expect(list()).toEqual([ada, inside(bea, 'Beach')])
    expect(list()![0]).toBe(before)
  })

  it('ends up as main has it, whatever order answers and events come in', async () => {
    const { asked, answer, push, ask, list } = setup()
    const people = Array.from({ length: 5 }, (_, index) =>
      vrcFriend({ platformUserId: `usr_${index}`, displayName: `Friend ${index}` })
    )
    let friends: Friend[] = people.slice(0, 3)
    let revision = 0
    /** What main has sent and the window has not heard, each kind in order. */
    const answers: FriendsAnswer[] = []
    const events: FriendEvent[] = []
    const happens = (event: BroadcastAdapterEvent): void => {
      revision += 1
      friends = applyFriendEvent(friends, event)
      events.push({ ...event, revision })
    }
    const deliverAnswer = async (): Promise<void> => {
      const next = answers.shift()
      if (next) await answer(structuredClone(next))
    }
    const deliverEvent = async (): Promise<void> => {
      const next = events.shift()
      if (next) await push(next.revision, next)
    }

    const next = numbers(1)
    for (let round = 1; round <= 200; round++) {
      for (let step = 0; step < 20; step++) {
        const friend = people[next(people.length)]!
        const { platformUserId } = friend
        switch (next(7)) {
          case 0:
          case 1:
            happens({
              type: 'friend-presence',
              platform: 'vrchat',
              friend: inside(friend, `Room ${next(4)}`)
            })
            break
          case 2:
            happens(
              next(2) === 0
                ? removed(friend)
                : { type: 'friend-offline', platform: 'vrchat', platformUserId }
            )
            break
          case 3:
            if (answers.length < asked.length) answers.push(friendsAnswer(friends, { revision }))
            break
          case 4:
            await deliverAnswer()
            break
          case 5:
            await deliverEvent()
            break
          case 6:
            await ask()
        }
      }
      while (answers.length < asked.length) answers.push(friendsAnswer(friends, { revision }))
      while (answers.length > 0 || events.length > 0) {
        await (next(2) === 0 ? deliverAnswer() : deliverEvent())
      }
      expect(byId(list()!), `round ${round}`).toEqual(byId(friends))
    }
  })
})

describe('whether someone is a friend', () => {
  it('says nothing until there is a list, then follows it', async () => {
    const client = newClient()
    const { result } = renderHook(() => useFriend('vrchat', 'bea'), {
      wrapper: clientWrapper(client)
    })
    expect(result.current).toBeUndefined()
    act(() => void client.setQueryData(friendsQueryKey('vrchat'), [ada]))
    await waitFor(() => expect(result.current).toBeNull())
    act(() => void client.setQueryData(friendsQueryKey('vrchat'), [ada, bea]))
    await waitFor(() => expect(result.current).toEqual(bea))
  })
})
