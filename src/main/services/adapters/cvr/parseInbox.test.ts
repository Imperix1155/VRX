import { describe, expect, it } from 'vitest'
import { parseCvrInboxFrame } from './parseInbox'

const USER = '0f8fad5b-d9cb-469f-a165-70867728950e'
const WORLD = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
const INSTANCE = 'i+0123456789abcdef-012345-abcdef-01234567'

const invite = (extra: Record<string, unknown>): Record<string, unknown> => ({
  Id: 'inv-1',
  User: { Id: USER, Name: 'Alice' },
  ...extra
})

describe('parseCvrInboxFrame: where an invite leads', () => {
  it('reads the instance and the world in either casing', () => {
    expect(
      parseCvrInboxFrame('invite', [
        invite({ World: { Id: WORLD, Name: 'Pug Lounge' }, InstanceId: INSTANCE })
      ]).items[0]?.location
    ).toEqual({ worldId: WORLD, instanceId: INSTANCE })
    expect(
      parseCvrInboxFrame('invite', [
        { id: 'inv-1', user: { id: USER }, world: { id: WORLD }, instanceId: INSTANCE }
      ]).items[0]?.location
    ).toEqual({ worldId: WORLD, instanceId: INSTANCE })
  })

  it('keeps the instance when the invite names no world, or a malformed one', () => {
    for (const world of [undefined, { Id: 'not-a-guid' }, { Id: 42 }, 'World']) {
      expect(
        parseCvrInboxFrame('invite', [invite({ World: world, InstanceId: INSTANCE })]).items[0]
          ?.location
      ).toEqual({ worldId: '', instanceId: INSTANCE })
    }
  })

  it.each([undefined, 42, '', 'i+abc', WORLD, `${INSTANCE}&startInVR=true`, ` ${INSTANCE}`])(
    'keeps the row but no location for a malformed instance: %s',
    (instanceId) => {
      const { items, complete } = parseCvrInboxFrame('invite', [
        invite({ World: { Id: WORLD, Name: 'Pug Lounge' }, InstanceId: instanceId })
      ])
      expect(complete).toBe(true)
      expect(items[0]?.worldName).toBe('Pug Lounge')
      expect(items[0]?.location).toBeNull()
    }
  )

  it('keeps no location for an invite request or a friend request', () => {
    const request = parseCvrInboxFrame('invite-request', [
      { Id: 'req-1', Sender: { Id: USER }, InstanceId: INSTANCE }
    ]).items[0]
    expect(request).toBeDefined()
    expect(request?.location).toBeUndefined()
    const friend = parseCvrInboxFrame('friend-request', [{ Id: USER, InstanceId: INSTANCE }])
      .items[0]
    expect(friend).toBeDefined()
    expect(friend?.location).toBeUndefined()
  })
})

describe('parseCvrInboxFrame: what it holds', () => {
  it('names the world, or the instance without its number', () => {
    const named = (extra: Record<string, unknown>): string | null | undefined =>
      parseCvrInboxFrame('invite', [invite(extra)]).items[0]?.worldName
    const InstanceName = `Cafe (#${42})`
    expect(named({ World: { Id: WORLD, Name: 'Pug Lounge' }, InstanceName })).toBe('Pug Lounge')
    expect(named({ InstanceName })).toBe('Cafe')
    expect(named({ InstanceName: `(#${42})` })).toBeNull()
    expect(named({})).toBeNull()
  })

  it('may be one record instead of a list, in either casing', () => {
    const one = { id: 'req-1', sender: { id: USER, name: ' Bob ' } }
    expect(parseCvrInboxFrame('invite-request', one)).toEqual({
      items: [
        {
          sourceId: 'req-1',
          kind: 'invite-request',
          senderId: USER,
          senderName: 'Bob',
          worldName: null
        }
      ],
      complete: true
    })
  })

  it('is at most fifty at a time, without those that do not say who', () => {
    const odd = { Id: 'inv-3', User: { Id: 'not-a-guid', Name: 'Mallory' } }
    expect(parseCvrInboxFrame('invite', [odd, invite({})])).toMatchObject({
      items: [{ sourceId: 'inv-1' }],
      complete: false
    })
    const many = Array.from({ length: 80 }, (_, i) => ({
      Id: `${String(i).padStart(8, '0')}-1111-1111-1111-111111111111`,
      Name: `P${i}`
    }))
    expect(parseCvrInboxFrame('friend-request', many).items).toHaveLength(50)
  })
})
