/**
 * CvrPipeline tests (VRX-147) — a fake socket drives the CVR wire specifics:
 * header auth on the upgrade, clean-JSON envelope in BOTH casings,
 * ONLINE_FRIENDS → presence-snapshot, outgoing RequestType senders, and the
 * inherited reconnect discipline. No network.
 */
import { describe, expect, it, vi } from 'vitest'
import type { AdapterEvent } from '@shared/types'
import { MAX_UNUSABLE_FULL_SET_RESYNCS, CvrPipeline } from './CvrPipeline'
import { FakeSocket } from '../__testutils__/fakeSocket'

const tick = (): Promise<void> => new Promise((r) => setImmediate(r))

interface Rig {
  pipeline: CvrPipeline
  events: AdapterEvent[]
  sockets: FakeSocket[]
  dials: Array<{ url: string; headers: Record<string, string> }>
  headersProvider: ReturnType<typeof vi.fn>
}

const AUTH_HEADERS = { Username: 'cvr-user', AccessKey: 'ak_1', 'User-Agent': 'VRX' }

function rig(opts: { headers?: Record<string, string> | null } = {}): Rig {
  const events: AdapterEvent[] = []
  const sockets: FakeSocket[] = []
  const dials: Array<{ url: string; headers: Record<string, string> }> = []
  const headersValue = 'headers' in opts ? opts.headers : AUTH_HEADERS
  const headersProvider = vi.fn(() => Promise.resolve(headersValue ?? null))

  const pipeline = new CvrPipeline({
    headersProvider,
    onEvent: (e) => events.push(e),
    socketFactory: (url, headers) => {
      dials.push({ url, headers })
      const s = new FakeSocket()
      sockets.push(s)
      return s
    },
    sleepFn: () => tick()
  })

  return { pipeline, events, sockets, dials, headersProvider }
}

const frame = (envelope: unknown): string => JSON.stringify(envelope)

// Real CVR ids are GUIDs; the roster + pipeline both normalize via
// cvrUserId (lowercase + GUID-validate), so fixtures MUST be
// valid GUIDs or they're (correctly) skipped.
const G1 = '11111111-1111-1111-1111-111111111111'
const G2 = '22222222-2222-2222-2222-222222222222'

describe('CvrPipeline', () => {
  it('dials the CVR WS URL with the auth headers on the upgrade (never a query token)', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()

    expect(r.dials[0]!.url).toBe('wss://api.chilloutvr.net/1/users/ws')
    expect(r.dials[0]!.headers).toEqual(AUTH_HEADERS)
    expect(r.events).toEqual([
      { type: 'connection', platform: 'chilloutvr', health: 'reconnecting' }
    ])
    r.sockets[0]!.fire('open')
    expect(r.events).toEqual([
      { type: 'connection', platform: 'chilloutvr', health: 'reconnecting' },
      { type: 'connection', platform: 'chilloutvr', health: 'live' }
    ])
    r.pipeline.stop()
  })

  it('maps a full ONLINE_FRIENDS set to a presence-snapshot (real PascalCase + numeric privacy)', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')

    r.sockets[0]!.fire(
      'message',
      frame({
        ResponseType: 10,
        Message: null, // CVR sends null here — must not reject the payload
        Data: [
          {
            Id: G1,
            IsOnline: true,
            IsConnected: true,
            Instance: { Id: 'i_abc', Name: 'Chill Lounge', Privacy: 2 } // 2 = friends (live-confirmed)
          },
          { Id: G2, IsOnline: true, Instance: null }
        ]
      })
    )

    expect(r.events.at(-1)).toEqual({
      type: 'presence-snapshot',
      platform: 'chilloutvr',
      entries: [
        {
          platformUserId: G1,
          presence: { state: 'in-game' },
          instance: {
            worldId: 'i_abc',
            instanceId: 'i_abc',
            worldName: 'Chill Lounge',
            thumbnailUrl: null,
            type: 'friends',
            openness: 'friends',
            isGroup: false,
            groupName: null,
            groupId: null,
            groupImageUrl: null,
            region: null,
            userCount: null
          }
        },
        { platformUserId: G2, presence: { state: 'in-game' }, instance: null }
      ]
    })
    r.pipeline.stop()
  })

  it('accepts the camelCase entry casing too (CVRX-documented shape)', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')

    r.sockets[0]!.fire(
      'message',
      frame({ responseType: 10, data: [{ id: G1, isOnline: true, instance: null }] })
    )

    expect(r.events.at(-1)).toMatchObject({
      type: 'presence-snapshot',
      entries: [{ platformUserId: G1 }]
    })
    r.pipeline.stop()
  })

  it('DELTA updates merge into the online set — full set re-emitted, not replaced (the offline-flip bug)', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')

    // Connect: full set of two.
    r.sockets[0]!.fire(
      'message',
      frame({
        ResponseType: 10,
        Data: [
          { Id: G1, IsOnline: true, Instance: null },
          { Id: G2, IsOnline: true, Instance: null }
        ]
      })
    )
    // Delta: a SINGLE entry (G1 changed worlds). G2 must NOT vanish.
    r.sockets[0]!.fire(
      'message',
      frame({
        ResponseType: 10,
        Data: [{ Id: G1, IsOnline: true, Instance: { Id: 'i_new', Name: 'New World', Privacy: 0 } }]
      })
    )

    const e = r.events.at(-1)
    if (e?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    expect([...e.entries.map((x) => x.platformUserId)].sort()).toEqual([G1, G2].sort())
    expect(e.entries.find((x) => x.platformUserId === G1)!.instance).toMatchObject({
      worldName: 'New World',
      type: 'public'
    })
    r.pipeline.stop()
  })

  it('IsOnline:false in a delta EVICTS the friend from the set (they went offline)', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')

    r.sockets[0]!.fire(
      'message',
      frame({
        ResponseType: 10,
        Data: [
          { Id: G1, IsOnline: true, Instance: null },
          { Id: G2, IsOnline: true, Instance: null }
        ]
      })
    )
    r.sockets[0]!.fire('message', frame({ ResponseType: 10, Data: [{ Id: G1, IsOnline: false }] }))

    const e = r.events.at(-1)
    if (e?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    expect(e.entries.map((x) => x.platformUserId)).toEqual([G2])
    r.pipeline.stop()
  })

  it('a MALFORMED instance degrades to null — presence SURVIVES (never skip the entry)', async () => {
    // A skipped entry would read as absent-from-snapshot ⇒ wrongly OFFLINE.
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')

    r.sockets[0]!.fire(
      'message',
      frame({
        ResponseType: 10,
        Data: [
          { Id: G1, IsOnline: true, Instance: 42 }, // instance not an object → null
          { Id: G2, IsOnline: true, Instance: { Name: 'no id' } } // id-less object → null (not worldId:'')
        ]
      })
    )

    const e = r.events.at(-1)
    if (e?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    expect(e.entries).toHaveLength(2) // BOTH survive, in-game with null instance
    expect(e.entries.every((x) => x.presence.state === 'in-game' && x.instance === null)).toBe(true)
    r.pipeline.stop()
  })

  it.each([
    [0, 'public', 'public', false],
    [1, 'friends-of-friends', 'friends-plus', false],
    [2, 'friends', 'friends', false],
    [3, 'members-only', 'invite', true],
    [4, 'everyone-can-invite', 'invite-plus', false],
    [5, 'owner-must-invite', 'invite', false],
    [6, 'friends-of-members', 'friends-plus', true],
    [7, 'group-public', 'public', true]
  ] as const)('numeric Privacy %i maps to %s', async (privacy, type, openness, isGroup) => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')

    r.sockets[0]!.fire(
      'message',
      frame({
        ResponseType: 10,
        Data: [
          {
            Id: G1,
            IsOnline: true,
            Instance: { Id: 'i_priv', Name: 'Privacy Room', Privacy: privacy }
          }
        ]
      })
    )

    const e = r.events.at(-1)
    if (e?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    expect(e.entries[0]!.instance).toMatchObject({ type, openness, isGroup })
    r.pipeline.stop()
  })

  it('tags an unmapped numeric Privacy while preserving its restrictive degradation', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')

    r.sockets[0]!.fire(
      'message',
      frame({
        ResponseType: 10,
        Data: [{ Id: G1, IsOnline: true, Instance: { Id: 'i_future', Name: null, Privacy: 8 } }]
      })
    )

    const e = r.events.at(-1)
    if (e?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    expect(e.entries[0]!.instance).toMatchObject({
      type: 'owner-must-invite',
      openness: 'invite',
      opennessUnknown: true
    })
    r.pipeline.stop()
  })

  it('handles the falsy edges: ResponseType 0 routes (unrouted popup), Data:null tolerated', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')
    r.sockets[0]!.fire('message', frame({ ResponseType: 10, Data: [] })) // the full set: nobody online
    const baseline = r.events.length

    r.sockets[0]!.fire('message', frame({ ResponseType: 0, Data: { popup: true } })) // MENU_POPUP: recognized-unrouted, must not crash on falsy 0
    r.sockets[0]!.fire('message', frame({ ResponseType: 10, Data: null })) // null Data on a routed type → dropped, no throw
    r.sockets[0]!.fire('message', frame({ ResponseType: 11, Data: null })) // trigger-only ignores payload

    expect(r.events.length).toBe(baseline + 1)
    expect(r.events.at(-1)).toEqual({ type: 'roster-changed', platform: 'chilloutvr' })
    r.pipeline.stop()
  })

  it('send is gated on the OPEN window: false pre-open and false after close (never silent-drop)', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()

    // Socket constructed but 'open' not yet fired — ws would throw here.
    expect(r.pipeline.send('friend-request', 'cvr_pre')).toBe(false)
    expect(r.sockets[0]!.sent).toHaveLength(0)

    r.sockets[0]!.fire('open')
    expect(r.pipeline.send('friend-request', 'cvr_mid')).toBe(true)

    // While closing, ws takes a frame and drops it without a word.
    r.sockets[0]!.readyState = 2
    expect(r.pipeline.send('block', 'cvr_closing')).toBe(false)
    r.sockets[0]!.fire('close')
    expect(r.pipeline.send('friend-request', 'cvr_post')).toBe(false)
    expect(r.sockets[0]!.sent).toHaveLength(1) // only the mid-window send
    r.pipeline.stop()
  })

  it('skips entries with a missing or non-GUID id; valid GUIDs survive (per-entry validation)', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')

    r.sockets[0]!.fire(
      'message',
      frame({
        ResponseType: 10,
        Data: [
          { nope: true }, // no id at all
          { Id: 'not-a-guid', IsOnline: true }, // id present but not a GUID → skipped
          { Id: G1, IsOnline: true, Instance: null }, // valid
          42 // not an object
        ]
      })
    )

    const e = r.events.at(-1)
    if (e?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    expect(e.entries).toHaveLength(1)
    expect(e.entries[0]!.platformUserId).toBe(G1)
    r.pipeline.stop()
  })

  it('emits no snapshot when every entry of a non-empty frame is malformed', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')
    // A valid full set first, so the frames below are mid-session deltas.
    r.sockets[0]!.fire('message', frame({ ResponseType: 10, Data: [{ Id: G1, IsOnline: true }] }))
    const ok = r.events.at(-1)
    if (ok?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    expect(ok.entries.map((x) => x.platformUserId)).toEqual([G1])

    r.sockets[0]!.fire('message', frame({ ResponseType: 10, Data: [{ nope: true }] }))
    expect(r.events.at(-1)).toBe(ok)
    // A malformed delta never triggers a resync reconnect.
    expect(r.sockets[0]!.close).not.toHaveBeenCalled()
    r.pipeline.stop()
  })

  it('reconnects a bounded number of times when the connect full set is unusable', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    const garbage = frame({ ResponseType: 10, Data: [{ nope: true }, { Id: 'not-a-guid' }] })

    for (let attempt = 0; attempt < MAX_UNUSABLE_FULL_SET_RESYNCS; attempt++) {
      const socket = r.sockets.at(-1)!
      socket.fire('open')
      socket.fire('message', garbage)
      expect(r.events.some((e) => e.type === 'presence-snapshot')).toBe(false)
      expect(socket.close).toHaveBeenCalledOnce()
      await tick()
      await tick()
      expect(r.sockets.at(-1)).not.toBe(socket)
    }

    // Budget spent: stay connected and wait for deltas instead of looping.
    const last = r.sockets.at(-1)!
    last.fire('open')
    last.fire('message', garbage)
    expect(last.close).not.toHaveBeenCalled()
    expect(r.events.some((e) => e.type === 'presence-snapshot')).toBe(false)

    // A later valid frame still applies.
    last.fire('message', frame({ ResponseType: 10, Data: [{ Id: G1, IsOnline: true }] }))
    const e = r.events.at(-1)
    if (e?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    expect(e.entries.map((x) => x.platformUserId)).toEqual([G1])
    r.pipeline.stop()
  })

  it.each([{ Data: { Id: G1, IsOnline: true } }, { Data: null }, {}])(
    'never takes a change for the full set after an unreadable one (%j)',
    async (unreadable) => {
      const r = rig()
      r.pipeline.start()
      await tick()
      const socket = r.sockets[0]!
      // As `ws` does it: closing takes a moment, and frames still arrive in it.
      socket.close.mockImplementation(() => {
        socket.readyState = 2
      })
      socket.fire('open')
      socket.fire('message', frame({ ResponseType: 10, ...unreadable }))
      expect(socket.close).toHaveBeenCalledOnce()
      socket.fire('message', frame({ ResponseType: 10, Data: [{ Id: G1, IsOnline: true }] }))
      expect(r.events.some((e) => e.type === 'presence-snapshot')).toBe(false)

      socket.fire('close')
      await tick()
      await tick()
      const fresh = r.sockets.at(-1)!
      expect(fresh).not.toBe(socket)
      fresh.fire('open')
      fresh.fire(
        'message',
        frame({
          ResponseType: 10,
          Data: [
            { Id: G1, IsOnline: true },
            { Id: G2, IsOnline: true }
          ]
        })
      )
      const full = r.events.at(-1)
      if (full?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
      expect(full.entries.map((x) => x.platformUserId)).toEqual([G1, G2])
      r.pipeline.stop()
    }
  )

  it('resets the resync budget after a usable full set', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    const garbage = frame({ ResponseType: 10, Data: [{ nope: true }] })
    r.sockets[0]!.fire('open')
    r.sockets[0]!.fire('message', garbage)
    await tick()
    await tick()
    const s1 = r.sockets.at(-1)!
    s1.fire('open')
    s1.fire('message', frame({ ResponseType: 10, Data: [{ Id: G1, IsOnline: true }] }))
    s1.fire('close')
    await tick()
    await tick()
    for (let attempt = 0; attempt < MAX_UNUSABLE_FULL_SET_RESYNCS; attempt++) {
      const socket = r.sockets.at(-1)!
      socket.fire('open')
      socket.fire('message', garbage)
      expect(socket.close).toHaveBeenCalledOnce()
      await tick()
      await tick()
    }
    r.pipeline.stop()
  })

  it('keeps a known friend online across reconnect when their full-set entry is malformed', async () => {
    const G3 = '33333333-3333-3333-3333-333333333333'
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')
    r.sockets[0]!.fire(
      'message',
      frame({
        ResponseType: 10,
        Data: [
          { Id: G1, IsOnline: true, Instance: { Id: 'i+old-room', Name: 'Old Room', Privacy: 0 } },
          { Id: G2, IsOnline: true, Instance: null }
        ]
      })
    )

    r.sockets[0]!.fire('close')
    await tick()
    await tick()
    const s1 = r.sockets.at(-1)!
    expect(s1).not.toBe(r.sockets[0])
    s1.fire('open')
    // Reconnect full set: G1 readable-but-malformed (IsOnline not a boolean),
    // G3 malformed and never seen before, plus an unidentifiable entry.
    s1.fire(
      'message',
      frame({
        ResponseType: 10,
        Data: [
          { Id: G1, IsOnline: 'yes' },
          { Id: G3, IsOnline: 'yes' },
          { IsOnline: true },
          { Id: G2, IsOnline: true, Instance: null }
        ]
      })
    )
    const full = r.events.at(-1)
    if (full?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    // G1 keeps its last known presence; G3 has none to keep, so stays absent.
    expect(full.entries.map((x) => x.platformUserId).sort()).toEqual([G1, G2])
    // Online state only: the pre-disconnect room is never republished as a join target.
    expect(full.entries.find((x) => x.platformUserId === G1)?.instance).toBeNull()

    // Once the full set is applied, carry-over ends: a later explicit leave
    // evicts, and a malformed delta changes nothing.
    s1.fire('message', frame({ ResponseType: 10, Data: [{ Id: G1, IsOnline: false }] }))
    s1.fire('message', frame({ ResponseType: 10, Data: [{ Id: G1, IsOnline: 'yes' }] }))
    const after = r.events.at(-1)
    if (after?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    expect(after.entries.map((x) => x.platformUserId)).toEqual([G2])
    r.pipeline.stop()
  })

  it('emits carried-over friends when every entry of the reconnect full set is malformed', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')
    r.sockets[0]!.fire(
      'message',
      frame({ ResponseType: 10, Data: [{ Id: G1, IsOnline: true, Instance: null }] })
    )
    r.sockets[0]!.fire('close')
    await tick()
    await tick()
    const s1 = r.sockets.at(-1)!
    s1.fire('open')
    s1.fire('message', frame({ ResponseType: 10, Data: [{ Id: G1, IsOnline: 'yes' }, { x: 1 }] }))
    const e = r.events.at(-1)
    if (e?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    expect(e.entries).toEqual([
      { platformUserId: G1, presence: { state: 'in-game' }, instance: null }
    ])
    r.pipeline.stop()
  })

  it('keeps the carry-over across a resync reconnect for an unusable full set', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')
    r.sockets[0]!.fire('message', frame({ ResponseType: 10, Data: [{ Id: G1, IsOnline: true }] }))
    r.sockets[0]!.fire('close')
    await tick()
    await tick()
    // Unusable full set with nothing to restore ⇒ resync reconnect, no snapshot.
    const s1 = r.sockets.at(-1)!
    const before = r.events.length
    s1.fire('open')
    s1.fire('message', frame({ ResponseType: 10, Data: [{ x: 1 }] }))
    expect(s1.close).toHaveBeenCalledOnce()
    expect(r.events.slice(before).some((e) => e.type === 'presence-snapshot')).toBe(false)
    await tick()
    await tick()
    // The fresh full set still restores G1 from the original carry-over.
    const s2 = r.sockets.at(-1)!
    expect(s2).not.toBe(s1)
    s2.fire('open')
    s2.fire('message', frame({ ResponseType: 10, Data: [{ Id: G1, IsOnline: 'yes' }] }))
    const e = r.events.at(-1)
    if (e?.type !== 'presence-snapshot') throw new Error('expected presence-snapshot')
    expect(e.entries.map((x) => x.platformUserId)).toEqual([G1])
    expect(s2.close).not.toHaveBeenCalled()
    r.pipeline.stop()
  })

  it('maps FRIEND_LIST_UPDATED to roster-changed (trigger-only)', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')

    r.sockets[0]!.fire('message', frame({ ResponseType: 11, Data: null }))

    expect(r.events.at(-1)).toEqual({ type: 'roster-changed', platform: 'chilloutvr' })
    r.pipeline.stop()
  })

  it('drops recognized-unrouted, unknown, and malformed frames without throwing', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')
    const baseline = r.events.length

    r.sockets[0]!.fire('message', frame({ ResponseType: 25, Data: [] })) // FRIEND_REQUESTS: nothing in it
    r.sockets[0]!.fire('message', frame({ ResponseType: 2, Data: {} })) // PUSH_NOTIFICATION: unrouted
    r.sockets[0]!.fire('message', frame({ ResponseType: 99, Data: {} })) // unknown
    r.sockets[0]!.fire('message', 'not json')
    r.sockets[0]!.fire('message', frame({ Message: 'no type field' }))
    r.sockets[0]!.fire('message', Buffer.from(frame({ ResponseType: 11 }))) // Buffer decode

    expect(r.events.length).toBe(baseline + 1) // only the Buffer roster-changed
    expect(r.events.at(-1)).toEqual({ type: 'roster-changed', platform: 'chilloutvr' })
    r.pipeline.stop()
  })

  it('routes invites, invite requests and friend requests to the inbox in either casing', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')
    const baseline = r.events.length

    r.sockets[0]!.fire(
      'message',
      frame({
        ResponseType: 15,
        Data: [
          {
            Id: 'inv-1',
            User: { Id: G1.toUpperCase(), Name: 'Alice' },
            World: { Id: G2, Name: 'Pug Lounge' },
            InstanceId: 'i+0123456789abcdef-012345-abcdef-01234567',
            InstanceName: 'Pug Lounge (#42)'
          },
          // No world object: the instance name stands in, without its number.
          { id: 'inv-2', user: { id: G2, name: 'Bob' }, instanceName: 'Cafe (#7)' },
          { Id: 'inv-3', User: { Id: 'not-a-guid', Name: 'Mallory' } }
        ]
      })
    )
    r.sockets[0]!.fire(
      'message',
      frame({ responseType: 20, data: { id: 'req-1', sender: { id: G2, name: 'Bob' } } })
    )
    r.sockets[0]!.fire('message', frame({ ResponseType: 25, Data: [{ Id: G1, Name: 'Alice' }] }))

    expect(r.events.slice(baseline)).toEqual([
      {
        type: 'inbox',
        platform: 'chilloutvr',
        change: {
          op: 'add',
          entries: [
            {
              sourceId: 'inv-1',
              kind: 'invite',
              senderId: G1,
              senderName: 'Alice',
              worldName: 'Pug Lounge',
              location: {
                worldId: G2,
                instanceId: 'i+0123456789abcdef-012345-abcdef-01234567'
              }
            },
            {
              sourceId: 'inv-2',
              kind: 'invite',
              senderId: G2,
              senderName: 'Bob',
              worldName: 'Cafe',
              location: null
            }
          ]
        }
      },
      {
        type: 'inbox',
        platform: 'chilloutvr',
        change: {
          op: 'add',
          entries: [
            {
              sourceId: 'req-1',
              kind: 'invite-request',
              senderId: G2,
              senderName: 'Bob',
              worldName: null
            }
          ]
        }
      },
      {
        type: 'inbox',
        platform: 'chilloutvr',
        change: {
          op: 'add',
          entries: [
            {
              sourceId: G1,
              kind: 'friend-request',
              senderId: G1,
              senderName: 'Alice',
              worldName: null
            }
          ]
        }
      }
    ])
    r.pipeline.stop()
  })

  it('reads at most one bounded batch of inbox records from a frame', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')
    const many = Array.from({ length: 80 }, (_, i) => ({
      Id: `${String(i).padStart(8, '0')}-1111-1111-1111-111111111111`,
      Name: `P${i}`
    }))

    r.sockets[0]!.fire('message', frame({ ResponseType: 25, Data: many }))

    const event = r.events.at(-1)
    expect(event?.type).toBe('inbox')
    if (event?.type !== 'inbox' || event.change.op !== 'add') throw new Error('expected an add')
    expect(event.change.entries).toHaveLength(50)
    r.pipeline.stop()
  })

  it('sends the correct RequestType payloads for the action family (AC)', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')
    const sock = r.sockets[0]!

    const actions = ['friend-request', 'accept', 'decline', 'unfriend', 'block', 'unblock'] as const
    for (const action of actions) expect(r.pipeline.send(action, 'cvr_9')).toBe(true)

    expect(sock.sent).toEqual(
      [5, 6, 7, 8, 30, 31].map((RequestType) => ({ RequestType, Data: { id: 'cvr_9' } }))
    )
    r.pipeline.stop()
  })

  it('send while disconnected returns false and never throws (no queueing)', () => {
    const r = rig()
    // never started — no socket
    expect(r.pipeline.send('friend-request', 'cvr_9')).toBe(false)
    expect(r.pipeline.send('unblock', 'cvr_9')).toBe(false)
  })

  it('waits without dialing when headers are unavailable (no session)', async () => {
    const r = rig({ headers: null })
    r.pipeline.start()
    await tick()
    await tick()

    expect(r.dials).toHaveLength(0)
    // It says "connecting" once when it starts, then "down": there is no session.
    expect(r.events[0]).toMatchObject({ type: 'connection', health: 'reconnecting' })
    expect(r.events.length).toBeGreaterThan(1)
    expect(
      r.events.slice(1).every((event) => event.type === 'connection' && event.health === 'down')
    ).toBe(true)
    r.pipeline.stop()
  })

  it('reconnects after close with FRESH headers (inherited discipline)', async () => {
    const r = rig()
    r.pipeline.start()
    await tick()
    r.sockets[0]!.fire('open')
    r.sockets[0]!.fire('close')
    await tick()
    await tick()

    expect(r.events).toContainEqual({
      type: 'connection',
      platform: 'chilloutvr',
      health: 'reconnecting'
    })
    expect(r.headersProvider.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(r.dials.length).toBeGreaterThanOrEqual(2)
    r.pipeline.stop()
  })
})
