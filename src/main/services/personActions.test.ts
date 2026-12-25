import { describe, expect, it, vi, type Mock } from 'vitest'
import type { PersonAction } from '@shared/personActions'
import type { AdapterEvent, Platform } from '@shared/types'
import {
  AuthError,
  HttpStatusError,
  NetworkError,
  RateLimitError,
  SocketClosedError
} from './adapters/errors'
import {
  ActionRefusedError,
  type ActionTarget,
  type PersonActionsAdapter
} from './adapters/PersonActionsAdapter'
import type { RequestLease } from './adapters/RequestLease'
import { InboxService } from './inbox'
import {
  PERSON_ACTION_MAX_WAITING,
  PERSON_ACTION_SPACING_MS,
  PersonActionsService,
  type PersonActionsOptions
} from './personActions'

const FRIEND = 'usr_5a3c1e2d-0000-4000-8000-000000000001'
const SEARCHED = 'usr_5a3c1e2d-0000-4000-8000-000000000002'
const STRANGER = 'usr_5a3c1e2d-0000-4000-8000-000000000003'
const ASKING = 'usr_5a3c1e2d-0000-4000-8000-000000000004'
const REQUEST = 'not_5a3c1e2d-0000-4000-8000-000000000001'

class FakeAdapter implements PersonActionsAdapter {
  generation = 1
  signedIn = true
  connected = true
  error: Error | null = null
  gate: Promise<void> | null = null
  readonly act = vi.fn(async (...sent: [PersonAction, ActionTarget, RequestLease]) => {
    void sent
    if (this.gate) await this.gate
    if (this.error) throw this.error
  })

  constructor(readonly platform: Platform) {}

  canAct(): boolean {
    return this.connected
  }

  /** What went out: the action and whom it was about. */
  sent(): [PersonAction, string][] {
    return this.act.mock.calls.map(([action, { userId }]) => [action, userId])
  }

  /** Holds every write until the answer comes. */
  hold(): () => void {
    let answer = (): void => undefined
    this.gate = new Promise((resolve) => (answer = resolve))
    return answer
  }

  captureLease(): RequestLease | null {
    if (!this.signedIn) return null
    const { generation } = this
    return {
      generation,
      signal: new AbortController().signal,
      isCurrent: () => this.signedIn && generation === this.generation
    }
  }
}

interface Setup {
  vrc: FakeAdapter
  cvr: FakeAdapter
  service: PersonActionsService
  /** Who is on both friends lists. */
  friends: Set<string>
  /** Who asked, with the platform's record of it. */
  requests: Map<string, string>
  answered: Mock<(platform: Platform, userId: string) => void>
  clock: { now: number }
  /** How long each wait was. */
  waits: number[]
  log: Mock<PersonActionsOptions['log']>
}

function setup(): Setup {
  const vrc = new FakeAdapter('vrchat')
  const cvr = new FakeAdapter('chilloutvr')
  const friends = new Set([FRIEND])
  const requests = new Map([[ASKING, REQUEST]])
  const clock = { now: 10_000 }
  const waits: number[] = []
  const log = vi.fn()
  const answered = vi.fn((_platform: Platform, userId: string) => void requests.delete(userId))
  const service = new PersonActionsService({
    adapters: new Map<Platform, PersonActionsAdapter>([
      ['vrchat', vrc],
      ['chilloutvr', cvr]
    ]),
    inbox: { friendRequest: (_platform, userId) => requests.get(userId) ?? null, answered },
    isFriend: (_platform, userId) => friends.has(userId),
    isKnownPerson: (_platform, userId) => [FRIEND, SEARCHED].includes(userId),
    log,
    clock: () => clock.now,
    sleep: (ms) => {
      waits.push(ms)
      clock.now += ms
      return Promise.resolve()
    }
  })
  return { vrc, cvr, service, friends, requests, answered, clock, waits, log }
}

const no = (reason: string): { ok: false; reason: string } => ({ ok: false, reason })

describe('PersonActionsService: who it is about', () => {
  it('answers only a request that waits, then takes it out of the inbox', async () => {
    const { vrc, service, answered } = setup()
    await expect(service.act('vrchat', FRIEND, 'accept')).resolves.toEqual(no('unknown-request'))
    await expect(service.act('vrchat', ASKING, 'accept')).resolves.toEqual({ ok: true })
    expect(vrc.act.mock.calls).toEqual([
      ['accept', { userId: ASKING, requestId: REQUEST }, expect.objectContaining({ generation: 1 })]
    ])
    expect(answered).toHaveBeenCalledExactlyOnceWith('vrchat', ASKING)
    await expect(service.act('vrchat', ASKING, 'decline')).resolves.toEqual(no('unknown-request'))
  })

  it.each(['add', 'unfriend', 'block', 'unblock'] as const)(
    '%s: only for a friend or someone VRX showed',
    async (action) => {
      const { vrc, service, log } = setup()
      await expect(service.act('vrchat', STRANGER, action)).resolves.toEqual(no('unknown-person'))
      await expect(service.act('vrchat', '../auth/user', action)).resolves.toEqual(
        no('unknown-person')
      )
      expect(vrc.act).not.toHaveBeenCalled()
      expect(log).toHaveBeenCalledWith('person action failed', {
        platform: 'vrchat',
        action,
        reason: 'unknown-person'
      })
    }
  )

  it('asks no friend to be one, and unfriends nobody else', async () => {
    const { vrc, service } = setup()
    await expect(service.act('vrchat', FRIEND, 'add')).resolves.toEqual(no('already-friends'))
    await expect(service.act('vrchat', SEARCHED, 'unfriend')).resolves.toEqual(no('not-friend'))
    expect(vrc.act).not.toHaveBeenCalled()
  })

  it('sends the rest once each', async () => {
    const { vrc, service } = setup()
    for (const [userId, action] of [
      [SEARCHED, 'add'],
      [SEARCHED, 'block'],
      [SEARCHED, 'unblock'],
      [FRIEND, 'unfriend']
    ] as const) {
      await expect(service.act('vrchat', userId, action)).resolves.toEqual({ ok: true })
    }
    expect(vrc.sent()).toEqual([
      ['add', SEARCHED],
      ['block', SEARCHED],
      ['unblock', SEARCHED],
      ['unfriend', FRIEND]
    ])
  })
})

describe('PersonActionsService: when it goes out', () => {
  it('keeps two actions on one platform apart, a failed one too', async () => {
    const { vrc, cvr, service, clock, waits } = setup()
    vrc.error = new NetworkError('HTTP 500')
    await service.act('vrchat', FRIEND, 'block')
    vrc.error = null
    clock.now += 500
    await expect(service.act('vrchat', SEARCHED, 'add')).resolves.toEqual({ ok: true })
    expect(waits).toEqual([PERSON_ACTION_SPACING_MS - 500])
    // ChilloutVR has a line of its own.
    await expect(service.act('chilloutvr', FRIEND, 'block')).resolves.toEqual({ ok: true })
    expect(waits).toHaveLength(1)
    expect(cvr.act).toHaveBeenCalledTimes(1)
  })

  it('joins a second press for the same thing instead of sending twice', async () => {
    const { vrc, service } = setup()
    const answer = vrc.hold()
    const first = service.act('vrchat', FRIEND, 'block')
    const second = service.act('vrchat', FRIEND, 'block')
    answer()
    await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }])
    expect(vrc.act).toHaveBeenCalledTimes(1)
    // Pressed again later, it is a new one.
    await service.act('vrchat', FRIEND, 'block')
    expect(vrc.act).toHaveBeenCalledTimes(2)
  })

  it('lets a few presses wait their turn and refuses the rest', async () => {
    const { vrc, service, requests } = setup()
    const people = Array.from({ length: PERSON_ACTION_MAX_WAITING + 1 }, (_, n) => `person${n}`)
    for (const person of people) requests.set(person, `request-of-${person}`)
    const answer = vrc.hold()
    const pressed = people.map((person) => service.act('vrchat', person, 'accept'))
    await expect(pressed.at(-1)).resolves.toEqual(no('busy'))
    answer()
    expect(await Promise.all(pressed.slice(0, -1))).toEqual(
      people.slice(1).map(() => ({ ok: true }))
    )
    expect(vrc.act).toHaveBeenCalledTimes(PERSON_ACTION_MAX_WAITING)
  })

  it('decides again when a press has waited', async () => {
    const { vrc, service, friends, requests } = setup()
    requests.set('another', 'request-2')
    const answer = vrc.hold()
    const first = service.act('vrchat', ASKING, 'accept')
    const settled = service.act('vrchat', 'another', 'accept')
    const befriended = service.act('vrchat', SEARCHED, 'add')
    const left = service.act('vrchat', FRIEND, 'unfriend')
    requests.delete('another')
    friends.add(SEARCHED)
    friends.delete(FRIEND)
    answer()
    await expect(first).resolves.toEqual({ ok: true })
    await expect(settled).resolves.toEqual(no('unknown-request'))
    await expect(befriended).resolves.toEqual(no('already-friends'))
    await expect(left).resolves.toEqual(no('not-friend'))
    expect(vrc.act).toHaveBeenCalledTimes(1)
  })

  it('refuses at once while nothing could leave, and holds nothing back for later', async () => {
    const { cvr, service, waits } = setup()
    cvr.connected = false
    await expect(service.act('chilloutvr', FRIEND, 'unfriend')).resolves.toEqual(
      no('not-connected')
    )
    await expect(service.act('chilloutvr', ASKING, 'accept')).resolves.toEqual(no('not-connected'))
    expect(cvr.act).not.toHaveBeenCalled()
    cvr.connected = true
    await expect(service.act('chilloutvr', FRIEND, 'unfriend')).resolves.toEqual({ ok: true })
    expect(waits).toEqual([])
  })

  it('drops a press that waits when the account changes', async () => {
    const { vrc, service, answered } = setup()
    const answer = vrc.hold()
    const first = service.act('vrchat', ASKING, 'accept')
    const waiting = service.act('vrchat', FRIEND, 'unfriend')
    await vi.waitFor(() => expect(vrc.act).toHaveBeenCalledTimes(1))
    vrc.generation += 1
    // The new account's own press does not join the old one's.
    const next = service.act('vrchat', FRIEND, 'unfriend')
    answer()
    await expect(first).resolves.toEqual(no('not-authenticated'))
    await expect(waiting).resolves.toEqual(no('not-authenticated'))
    await expect(next).resolves.toEqual({ ok: true })
    // The old account's answer says nothing about the new account's inbox.
    expect(answered).not.toHaveBeenCalled()
    expect(vrc.sent()).toEqual([
      ['accept', ASKING],
      ['unfriend', FRIEND]
    ])
  })
})

describe('PersonActionsService: what went wrong', () => {
  it.each([
    [new NetworkError('HTTP 500'), 'unavailable'],
    [new HttpStatusError(503), 'unavailable'],
    [new RateLimitError(1_000), 'rate-limited'],
    [new AuthError(undefined, 401), 'not-authenticated'],
    // A refusal by a session that still works is no sign-out.
    [new AuthError(undefined, 403), 'unavailable'],
    [new SocketClosedError(), 'not-connected'],
    [new ActionRefusedError('no'), 'refused']
  ])('%s: sent once, says %s, and the request stays', async (error, reason) => {
    const { vrc, service, requests, log } = setup()
    vrc.error = error
    await expect(service.act('vrchat', ASKING, 'accept')).resolves.toEqual(no(reason))
    expect(vrc.act).toHaveBeenCalledTimes(1)
    expect(requests.has(ASKING)).toBe(true)
    // Never who.
    expect(log.mock.calls).toEqual([
      ['person action failed', { platform: 'vrchat', action: 'accept', reason }]
    ])
  })

  it('reads a refused Unfriend as no friends any more', async () => {
    const { vrc, service } = setup()
    vrc.error = new ActionRefusedError('no')
    await expect(service.act('vrchat', FRIEND, 'unfriend')).resolves.toEqual(no('not-friend'))
    await expect(service.act('vrchat', FRIEND, 'block')).resolves.toEqual(no('refused'))
  })

  it('needs a session', async () => {
    const { vrc, service } = setup()
    vrc.signedIn = false
    await expect(service.act('vrchat', FRIEND, 'block')).resolves.toEqual(no('not-authenticated'))
    expect(vrc.act).not.toHaveBeenCalled()
  })
})

describe('PersonActionsService with the real inbox', () => {
  // ChilloutVR names a friend request by its sender, so every request from one
  // person is the same record.
  const sender = 'b81d5892-5119-4f44-b473-7bf4ffda0458'
  const request: AdapterEvent = {
    type: 'inbox',
    platform: 'chilloutvr',
    change: {
      op: 'add',
      entries: [
        {
          sourceId: sender,
          kind: 'friend-request',
          senderId: sender,
          senderName: 'Kai',
          worldName: null
        }
      ]
    }
  }

  it.each(['decline', 'accept'] as const)(
    'after %s, the same person can ask again and is shown and alerted',
    async (answer) => {
      let now = 0
      const notify = vi.fn(() => true)
      const inbox = new InboxService({
        now: () => 1_000_000 + now,
        clock: () => now,
        onChanged: () => undefined,
        notify
      })
      const service = new PersonActionsService({
        adapters: new Map([['chilloutvr', new FakeAdapter('chilloutvr')]]),
        inbox,
        isFriend: () => false,
        isKnownPerson: () => false,
        log: () => undefined,
        clock: () => now,
        sleep: () => Promise.resolve()
      })
      inbox.consume(request)
      await expect(service.act('chilloutvr', sender, answer)).resolves.toEqual({ ok: true })
      expect(inbox.snapshot().items).toEqual([])

      // The socket repeating its list right after the answer changes nothing.
      now += 1_000
      inbox.consume(request)
      expect(inbox.snapshot().items).toEqual([])

      // Minutes later they send a new request.
      now += 5 * 60_000
      notify.mockClear()
      inbox.consume(request)
      expect(inbox.snapshot().items.map((item) => item.senderId)).toEqual([sender])
      expect(notify).toHaveBeenCalledOnce()
    }
  )
})
