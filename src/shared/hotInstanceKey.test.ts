import { describe, expect, it } from 'vitest'
import {
  hotInstanceKey,
  isHotInstanceMember,
  isWorldHidden,
  type HotMembershipView
} from './hotInstanceKey'

describe('hotInstanceKey (VRX-237)', () => {
  const at = (worldId: string, instanceId: string): { worldId: string; instanceId: string } => ({
    worldId,
    instanceId
  })

  it('names a VRChat instance by its world too: the instance id is unique only inside it', () => {
    const key = hotInstanceKey('vrchat', at('wrld_a', '12345~public'))
    expect(key).toBe('wrld_a\u000012345~public')
    expect(key).not.toBe(hotInstanceKey('vrchat', at('wrld_b', '12345~public')))
  })

  it('names a ChilloutVR instance by its own id, also once its world is known', () => {
    expect(hotInstanceKey('chilloutvr', at('instance-guid', 'instance-guid'))).toBe('instance-guid')
    expect(hotInstanceKey('chilloutvr', at('world-guid', 'instance-guid'))).toBe('instance-guid')
  })

  it('treats two instances of one world as two instances', () => {
    expect(hotInstanceKey('vrchat', at('wrld_1', 'wrld_1:aaa~public'))).not.toBe(
      hotInstanceKey('vrchat', at('wrld_1', 'wrld_1:bbb~public'))
    )
  })
})

// ─── Membership predicate (VRX-237 — one law for toast + cards) ─────────────

describe('isHotInstanceMember / isWorldHidden (VRX-237)', () => {
  const view = (overrides: Partial<HotMembershipView> = {}): HotMembershipView => ({
    platform: 'vrchat',
    presence: { state: 'in-game' },
    status: 'online',
    instance: { instanceId: 'wrld_1:12345~public' },
    ...overrides
  })

  it('includes a visible in-game friend', () => {
    expect(isHotInstanceMember(view())).toBe(true)
    expect(isHotInstanceMember(view({ status: 'join-me' }))).toBe(true)
  })

  it('excludes in-game VRChat Ask Me / DND — hidden-location is invisible to the hot system', () => {
    expect(isHotInstanceMember(view({ status: 'ask-me' }))).toBe(false)
    expect(isHotInstanceMember(view({ status: 'dnd' }))).toBe(false)
    expect(isWorldHidden(view({ status: 'ask-me' }))).toBe(true)
    expect(isWorldHidden(view({ status: 'dnd' }))).toBe(true)
  })

  it('excludes by STATE with a retained hidden status (offline / active)', () => {
    expect(isHotInstanceMember(view({ status: 'dnd', presence: { state: 'offline' } }))).toBe(false)
    expect(isHotInstanceMember(view({ status: 'ask-me', presence: { state: 'active' } }))).toBe(
      false
    )
    // …and an offline friend with a retained status is not "hidden" either —
    // there is no world to hide (VRX-69 nuance, preserved in the move).
    expect(isWorldHidden(view({ status: 'dnd', presence: { state: 'offline' } }))).toBe(false)
  })

  it('excludes a null instance', () => {
    expect(isHotInstanceMember(view({ instance: null }))).toBe(false)
  })

  it('CVR has no status axis — an in-game CVR friend is a visible member', () => {
    const cvr = view({ platform: 'chilloutvr', status: null, instance: { instanceId: 'i+abc' } })
    expect(isHotInstanceMember(cvr)).toBe(true)
    expect(isWorldHidden(cvr)).toBe(false)
    // CVR still needs the state + instance arms.
    expect(isHotInstanceMember(view({ platform: 'chilloutvr', status: null }))).toBe(true)
    expect(
      isHotInstanceMember(
        view({ platform: 'chilloutvr', status: null, presence: { state: 'offline' } })
      )
    ).toBe(false)
  })
})
