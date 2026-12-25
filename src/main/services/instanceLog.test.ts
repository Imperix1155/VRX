import { describe, expect, it, vi } from 'vitest'
import type { Platform } from '@shared/types'
import { HistoryDatabase } from './historyDatabase'
import { InstanceLog } from './instanceLog'

const VRC = 'vrchat:usr_me'

interface World {
  database: HistoryDatabase
  accounts: Partial<Record<Platform, string>>
  setSaving: (value: boolean) => void
  onChanged: ReturnType<typeof vi.fn>
  /** VRX's clock, for the moment the log is cleared. */
  setNow: (value: number) => void
  /** Rooms entered before this are no longer kept; null keeps them all. */
  setCutoff: (value: number | null) => void
  /** A log over the same saved copy, as a restart would build. */
  log: () => InstanceLog
}

function setup(): World {
  let saving = true
  let now = 0
  let cutoff: number | null = null
  const accounts: Partial<Record<Platform, string>> = {
    vrchat: VRC,
    chilloutvr: 'chilloutvr:me-1'
  }
  const database = new HistoryDatabase({ path: null })
  const onChanged = vi.fn()
  return {
    database,
    accounts,
    onChanged,
    setSaving: (value) => {
      saving = value
    },
    setNow: (value) => {
      now = value
    },
    setCutoff: (value) => {
      cutoff = value
    },
    log: () =>
      new InstanceLog({
        database,
        accountKeyFor: (platform) => accounts[platform] ?? null,
        isSaving: () => saving,
        onChanged,
        keepCutoff: () => cutoff,
        now: () => now
      })
  }
}

const all = { scope: [{ platform: 'vrchat' as const, before: null }] }

describe('InstanceLog', () => {
  it('saves a visit with who was there and when they left', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_b', displayName: 'Bob', at: 2_000 })
    log.leave('vrchat', 'usr_a', 5_000)

    expect(log.page(all)).toEqual({
      visits: [
        {
          id: expect.any(Number) as number,
          platform: 'vrchat',
          worldName: 'Pug Lounge',
          enteredAt: 1_000,
          leftAt: null,
          current: true,
          people: 2
        }
      ],
      hasMore: false
    })
    const visitId = log.page(all).visits[0]!.id
    expect(log.people('vrchat', visitId)).toEqual([
      { platformUserId: 'usr_a', displayName: 'Alice', joinedAt: 1_000, leftAt: 5_000 },
      { platformUserId: 'usr_b', displayName: 'Bob', joinedAt: 2_000, leftAt: null }
    ])

    log.exit('vrchat', 9_000)
    expect(log.page(all).visits[0]).toMatchObject({ leftAt: 9_000, current: false })
    expect(log.people('vrchat', visitId)[1]).toMatchObject({ leftAt: 9_000 })
    expect(world.onChanged).toHaveBeenCalled()
  })

  it('never counts the signed-in user as someone they met', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: null, at: 1_000 })
    log.join('vrchat', { platformUserId: 'USR_ME', displayName: 'Me', at: 1_000 })
    expect(log.page(all).visits[0]).toMatchObject({ people: 0, worldName: null })
  })

  it('saves nothing twice when the same steps are told again', () => {
    const world = setup()
    const replay = (log: InstanceLog): void => {
      log.batch(() => {
        log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
        log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 1_500 })
        log.leave('vrchat', 'usr_a', 2_000)
        log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 3_000 })
        log.exit('vrchat', 4_000)
        log.enter('vrchat', { instanceId: 'wrld_b:2', worldName: 'Night Market', at: 5_000 })
        log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 5_500 })
      })
    }
    replay(world.log())
    const restarted = world.log()
    replay(restarted)

    const { visits } = restarted.page(all)
    expect(visits.map((visit) => [visit.worldName, visit.leftAt, visit.current])).toEqual([
      ['Night Market', null, true],
      ['Pug Lounge', 4_000, false]
    ])
    expect(restarted.met('vrchat', 'usr_a')).toEqual({
      times: 2,
      // 500 ms, then 1,000 ms; the stay still open adds nothing yet.
      togetherMs: 1_500,
      lastAt: 5_500,
      lastWorldName: 'Night Market'
    })
    expect(restarted.met('vrchat', 'usr_nobody')).toBeNull()
  })

  it('ends an earlier visit whose end was never seen, at the last moment seen in it', () => {
    const world = setup()
    const first = world.log()
    first.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
    first.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 3_000 })
    // The game closed without saying so; VRX restarts and a new room begins.
    const second = world.log()
    second.enter('vrchat', { instanceId: 'wrld_b:2', worldName: 'Night Market', at: 50_000 })

    expect(second.page(all).visits.map((visit) => visit.leftAt)).toEqual([null, 3_000])
  })

  it('fills in a world name that arrives late, and keeps the first one', () => {
    const world = setup()
    const log = world.log()
    log.enter('chilloutvr', { instanceId: 'i-1', worldName: null, at: 1_000 })
    log.nameWorld('chilloutvr', 'Midnight Museum')
    log.nameWorld('chilloutvr', 'Something else')
    expect(
      log.page({ scope: [{ platform: 'chilloutvr', before: null }] }).visits[0]?.worldName
    ).toBe('Midnight Museum')
  })

  it('keeps each account to its own log and pages each from its own place', () => {
    const world = setup()
    const log = world.log()
    for (let n = 1; n <= 3; n++) {
      log.enter('vrchat', { instanceId: `wrld_a:${n}`, worldName: `V${n}`, at: n * 1_000 })
      log.enter('chilloutvr', { instanceId: `i-${n}`, worldName: `C${n}`, at: n * 1_000 + 500 })
    }
    const both = {
      scope: [
        { platform: 'vrchat' as const, before: { enteredAt: 3_000, id: 1 } },
        { platform: 'chilloutvr' as const, before: { enteredAt: 2_500, id: 1 } }
      ]
    }
    expect(log.page(both).visits.map((visit) => visit.worldName)).toEqual(['V2', 'C1', 'V1'])

    // Another VRChat account sees none of it, and cannot read its people.
    const visitId = log.page(all).visits[0]!.id
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 3_100 })
    world.accounts.vrchat = 'vrchat:usr_other'
    expect(log.page(all).visits).toEqual([])
    expect(log.people('vrchat', visitId)).toEqual([])
    expect(log.met('vrchat', 'usr_a')).toBeNull()
    // And nothing more is added to the first account's visit.
    log.join('vrchat', { platformUserId: 'usr_b', displayName: 'Bob', at: 3_200 })
    world.accounts.vrchat = VRC
    expect(log.people('vrchat', visitId).map((person) => person.platformUserId)).toEqual(['usr_a'])
  })

  it('continues between two rooms entered in the same second', () => {
    const log = setup().log()
    for (const name of ['First', 'Second', 'Third']) {
      log.enter('vrchat', { instanceId: `wrld_a:${name}`, worldName: name, at: 1_000 })
    }
    const [newest] = log.page(all).visits
    const next = log.page({ scope: [{ platform: 'vrchat', before: newest! }] })
    expect(next.visits.map((visit) => visit.worldName)).toEqual(['Second', 'First'])
  })

  it('ends the room at an account boundary', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 2_000 })
    log.clearPlatform('vrchat')
    expect(log.page(all).visits[0]).toMatchObject({ leftAt: 2_000, current: false })
  })

  it('saves nothing while saving is off', () => {
    const world = setup()
    const log = world.log()
    world.setSaving(false)
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 2_000 })
    world.setSaving(true)
    expect(log.page(all).visits).toEqual([])
  })

  it('clears one platform, or everything', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 2_000 })
    log.enter('chilloutvr', { instanceId: 'i-1', worldName: 'Museum', at: 1_000 })
    const cvr = { scope: [{ platform: 'chilloutvr' as const, before: null }] }

    log.clear(['vrchat'])
    expect(log.page(all).visits).toEqual([])
    expect(log.met('vrchat', 'usr_a')).toBeNull()
    expect(log.page(cvr).visits).toHaveLength(1)
    log.clearAll()
    expect(log.page(cvr).visits).toEqual([])
  })

  it('keeps a cleared log cleared when a source tells the same rooms again', () => {
    const world = setup()
    const replay = (log: InstanceLog): void => {
      log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
      log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 2_000 })
      log.enter('vrchat', { instanceId: 'wrld_b:2', worldName: 'Still here', at: 4_000 })
      log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 4_500 })
    }
    const cvr = { scope: [{ platform: 'chilloutvr' as const, before: null }] }
    const log = world.log()
    replay(log)
    log.enter('chilloutvr', { instanceId: 'i-1', worldName: 'Museum', at: 1_000 })
    world.setNow(5_000)
    log.clear(['vrchat'])

    // A restart reads the game's log from its first line.
    const restarted = world.log()
    replay(restarted)
    // Someone arriving after the clear, in the room entered before it.
    restarted.join('vrchat', { platformUserId: 'usr_b', displayName: 'Bob', at: 6_000 })
    expect(restarted.page(all).visits).toEqual([])
    expect(restarted.met('vrchat', 'usr_a')).toBeNull()
    // The other platform was not cleared, and what follows is saved as ever.
    restarted.enter('chilloutvr', { instanceId: 'i-1', worldName: 'Museum', at: 1_000 })
    expect(restarted.page(cvr).visits).toHaveLength(1)
    restarted.enter('vrchat', { instanceId: 'wrld_c:3', worldName: 'After', at: 7_000 })
    expect(restarted.page(all).visits.map((visit) => visit.worldName)).toEqual(['After'])

    world.setNow(8_000)
    restarted.clearAll()
    const again = world.log()
    replay(again)
    again.enter('vrchat', { instanceId: 'wrld_c:3', worldName: 'After', at: 7_000 })
    again.enter('chilloutvr', { instanceId: 'i-1', worldName: 'Museum', at: 1_000 })
    expect(again.page(all).visits).toEqual([])
    expect(again.page(cvr).visits).toEqual([])
  })

  it('saves no room older than what is kept, however a source tells it', () => {
    const world = setup()
    const log = world.log()
    world.setCutoff(5_000)
    // A game log read from its first line, with a room from before the limit.
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Too old', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 6_000 })
    expect(log.page(all).visits).toEqual([])
    expect(log.met('vrchat', 'usr_a')).toBeNull()
    log.enter('vrchat', { instanceId: 'wrld_b:2', worldName: 'Kept', at: 5_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 6_000 })
    expect(log.page(all).visits.map((visit) => visit.worldName)).toEqual(['Kept'])
    expect(log.met('vrchat', 'usr_a')).toMatchObject({ times: 1 })
  })

  it('removes visits past the age limit and keeps the one in progress', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Old', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 1_500 })
    log.enter('vrchat', { instanceId: 'wrld_b:2', worldName: 'Newer', at: 5_000 })
    log.enter('vrchat', { instanceId: 'wrld_c:3', worldName: 'Now', at: 9_000 })

    world.setCutoff(10_000)
    log.prune()
    expect(log.page(all).visits.map((visit) => visit.worldName)).toEqual(['Now'])
    expect(log.met('vrchat', 'usr_a')).toBeNull()

    log.enter('vrchat', { instanceId: 'wrld_d:4', worldName: 'Next', at: 12_000 })
    log.enter('vrchat', { instanceId: 'wrld_e:5', worldName: 'Last', at: 15_000 })
    world.database.pruneInstanceLog(null, 2, [])
    expect(log.page(all).visits.map((visit) => visit.worldName)).toEqual(['Last', 'Next'])
  })

  it('removes a visit VRX was closed in the middle of, once it is past the age limit', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Left open', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 1_500 })
    world.accounts.vrchat = 'vrchat:usr_other'

    const restarted = world.log()
    world.setCutoff(500)
    restarted.prune()
    world.accounts.vrchat = VRC
    expect(restarted.page(all).visits.map((visit) => visit.worldName)).toEqual(['Left open'])
    world.setCutoff(6_000)
    restarted.prune()
    expect(restarted.page(all).visits).toEqual([])
    expect(restarted.met('vrchat', 'usr_a')).toBeNull()
  })

  it('brings no removed room back after a longer choice, and still saves the rooms after it', () => {
    const world = setup()
    const replay = (log: InstanceLog): void => {
      log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Old', at: 1_000 })
      log.enter('vrchat', { instanceId: 'wrld_b:2', worldName: 'Older', at: 2_000 })
      log.enter('vrchat', { instanceId: 'wrld_c:3', worldName: 'Kept', at: 8_000 })
      log.exit('vrchat', 9_000)
    }
    const log = world.log()
    replay(log)
    log.enter('chilloutvr', { instanceId: 'i-1', worldName: 'Museum', at: 1_500 })
    log.exit('chilloutvr', 1_800)
    world.setCutoff(6_000)
    log.prune()

    // The longer choice, then a restart that reads the game's log again.
    world.setCutoff(null)
    const restarted = world.log()
    replay(restarted)
    expect(restarted.page(all).visits.map((visit) => visit.worldName)).toEqual(['Kept'])
    // Each account on its own, and never past the newest room removed.
    expect(world.database.instanceLogFloor(VRC)).toBe(2_000)
    expect(world.database.instanceLogFloor('chilloutvr:me-1')).toBe(1_500)
  })

  it('removes everything while nothing is saved', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Old', at: 1_000 })
    log.exit('vrchat', 2_000)
    world.setSaving(false)
    world.setNow(3_000)
    log.prune()
    expect(log.page(all).visits).toEqual([])
    expect(world.database.instanceLogFloor(VRC)).toBe(3_000)
  })
})
