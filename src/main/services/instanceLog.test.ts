import { describe, expect, it, vi } from 'vitest'
import type { HistoryListRequest } from '@shared/activity'
import type { InstanceVisit } from '@shared/instanceLog'
import { savedHistory, type SavedHistory } from './__testutils__/savedHistory'
import { InstanceLog } from './instanceLog'

const VRC = 'vrchat:usr_me'

interface World {
  saved: SavedHistory
  onChanged: ReturnType<typeof vi.fn>
  /** VRX's clock, for the moment the log is cleared. */
  setNow: (value: number) => void
  /** Rooms entered before this are no longer kept; null keeps them all. */
  setCutoff: (value: number | null) => void
  /** A log over the same saved copy, as a restart would build. */
  log: () => InstanceLog
}

function setup(): World {
  let now = 0
  let cutoff: number | null = null
  const saved = savedHistory()
  const onChanged = vi.fn()
  return {
    saved,
    onChanged,
    setNow: (value) => {
      now = value
    },
    setCutoff: (value) => {
      cutoff = value
    },
    log: () =>
      new InstanceLog({
        saved,
        now: () => now,
        keepCutoff: () => cutoff,
        onChanged
      })
  }
}

/** The newest rooms, VRChat's unless asked otherwise. */
function visits(log: InstanceLog, request: Partial<HistoryListRequest> = {}): InstanceVisit[] {
  return log.list({ platforms: ['vrchat'], count: 100, ...request }).rows
}

const worlds = (log: InstanceLog, request?: Partial<HistoryListRequest>): Array<string | null> =>
  visits(log, request).map((visit) => visit.worldName)

const cvr = { platforms: ['chilloutvr' as const] }

/** Remove the rooms entered before a moment, as `history.ts` does. */
function prune({ saved }: World, log: InstanceLog, before: number): void {
  saved.database.pruneInstanceLog(before, 100, log.inProgress())
}

describe('InstanceLog', () => {
  it('saves a visit with who was there and when they left', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_b', displayName: 'Bob', at: 2_000 })
    log.leave('vrchat', 'usr_a', 5_000)

    expect(visits(log)).toEqual([
      {
        id: expect.any(Number) as number,
        platform: 'vrchat',
        worldName: 'Pug Lounge',
        enteredAt: 1_000,
        leftAt: null,
        current: true,
        people: 2
      }
    ])
    const visitId = visits(log)[0]!.id
    expect(log.people('vrchat', visitId)).toEqual([
      { platformUserId: 'usr_a', displayName: 'Alice', joinedAt: 1_000, leftAt: 5_000 },
      { platformUserId: 'usr_b', displayName: 'Bob', joinedAt: 2_000, leftAt: null }
    ])

    log.exit('vrchat', 9_000)
    expect(visits(log)[0]).toMatchObject({ leftAt: 9_000, current: false })
    expect(log.people('vrchat', visitId)[1]).toMatchObject({ leftAt: 9_000 })
    expect(world.onChanged).toHaveBeenCalled()
  })

  it('never counts the signed-in user as someone they met', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: null, at: 1_000 })
    log.join('vrchat', { platformUserId: 'USR_ME', displayName: 'Me', at: 1_000 })
    expect(visits(log)[0]).toMatchObject({ people: 0, worldName: null })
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

    expect(
      visits(restarted).map((visit) => [visit.worldName, visit.leftAt, visit.current])
    ).toEqual([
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

  it('is still in the room from before the steps the disk refused', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
    vi.spyOn(world.saved.database, 'batch').mockImplementationOnce((step) => {
      step()
      return false
    })
    expect(log.batch(() => log.exit('vrchat', 4_000))).toBe(false)
    expect(log.inProgress()).toHaveLength(1)
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 3_000 })
    expect(visits(log)[0]).toMatchObject({ current: true, people: 1 })
  })

  it('ends an earlier visit whose end was never seen, at the last moment seen in it', () => {
    const world = setup()
    const first = world.log()
    first.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
    first.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 3_000 })
    // The game closed without saying so; VRX restarts and a new room begins.
    const second = world.log()
    second.enter('vrchat', { instanceId: 'wrld_b:2', worldName: 'Night Market', at: 50_000 })

    expect(visits(second).map((visit) => visit.leftAt)).toEqual([null, 3_000])
  })

  it('fills in a world name that arrives late, and keeps the first one', () => {
    const world = setup()
    const log = world.log()
    log.enter('chilloutvr', { instanceId: 'i-1', worldName: null, at: 1_000 })
    log.nameWorld('chilloutvr', 'Midnight Museum')
    log.nameWorld('chilloutvr', 'Something else')
    expect(worlds(log, cvr)).toEqual(['Midnight Museum'])
  })

  it('keeps each account to its own log, and lists both as far back as asked', () => {
    const world = setup()
    const log = world.log()
    for (let n = 1; n <= 3; n++) {
      log.enter('vrchat', { instanceId: `wrld_a:${n}`, worldName: `V${n}`, at: n * 1_000 })
      log.enter('chilloutvr', { instanceId: `i-${n}`, worldName: `C${n}`, at: n * 1_000 + 500 })
    }
    const both = log.list({ platforms: ['vrchat', 'chilloutvr'], count: 4 })
    expect(both.rows.map((visit) => visit.worldName)).toEqual(['C3', 'V3', 'C2', 'V2'])
    expect(both.hasMore).toBe(true)
    expect(log.list({ ...cvr, count: 3 }).hasMore).toBe(false)

    // Another VRChat account sees none of it, and cannot read its people.
    const visitId = visits(log)[0]!.id
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 3_100 })
    world.saved.accounts.vrchat = 'vrchat:usr_other'
    expect(visits(log)).toEqual([])
    expect(log.people('vrchat', visitId)).toEqual([])
    expect(log.met('vrchat', 'usr_a')).toBeNull()
    // And nothing more is added to the first account's visit.
    log.join('vrchat', { platformUserId: 'usr_b', displayName: 'Bob', at: 3_200 })
    world.saved.accounts.vrchat = VRC
    expect(log.people('vrchat', visitId).map((person) => person.platformUserId)).toEqual(['usr_a'])
  })

  it('lists rooms entered in the same second, the last one first', () => {
    const log = setup().log()
    for (const name of ['First', 'Second', 'Third']) {
      log.enter('vrchat', { instanceId: `wrld_a:${name}`, worldName: name, at: 1_000 })
    }
    expect(worlds(log)).toEqual(['Third', 'Second', 'First'])
  })

  it('ends the room at an account boundary', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 2_000 })
    log.clearPlatform('vrchat')
    expect(visits(log)[0]).toMatchObject({ leftAt: 2_000, current: false })
  })

  it('saves nothing while saving is off', () => {
    const world = setup()
    const log = world.log()
    world.saved.isSaving = false
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 2_000 })
    world.saved.isSaving = true
    expect(visits(log)).toEqual([])
  })

  it('clears one platform and leaves the other', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 2_000 })
    log.enter('chilloutvr', { instanceId: 'i-1', worldName: 'Museum', at: 1_000 })

    log.clear(['vrchat'])
    expect(visits(log)).toEqual([])
    expect(log.met('vrchat', 'usr_a')).toBeNull()
    expect(visits(log, cvr)).toHaveLength(1)
  })

  it('keeps a cleared log cleared when a source tells the same rooms again', () => {
    const world = setup()
    const replay = (log: InstanceLog): void => {
      log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Pug Lounge', at: 1_000 })
      log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 2_000 })
      log.enter('vrchat', { instanceId: 'wrld_b:2', worldName: 'Still here', at: 4_000 })
      log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 4_500 })
    }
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
    expect(visits(restarted)).toEqual([])
    expect(restarted.met('vrchat', 'usr_a')).toBeNull()
    // The other platform was not cleared, and what follows is saved as ever.
    restarted.enter('chilloutvr', { instanceId: 'i-1', worldName: 'Museum', at: 1_000 })
    expect(visits(restarted, cvr)).toHaveLength(1)
    restarted.enter('vrchat', { instanceId: 'wrld_c:3', worldName: 'After', at: 7_000 })
    expect(worlds(restarted)).toEqual(['After'])

    world.saved.database.deleteEverything(8_000)
    const again = world.log()
    replay(again)
    again.enter('vrchat', { instanceId: 'wrld_c:3', worldName: 'After', at: 7_000 })
    again.enter('chilloutvr', { instanceId: 'i-1', worldName: 'Museum', at: 1_000 })
    expect(visits(again)).toEqual([])
    expect(visits(again, cvr)).toEqual([])
  })

  it('saves no room older than what is kept, however a source tells it', () => {
    const world = setup()
    const log = world.log()
    world.setCutoff(5_000)
    // A game log read from its first line, with a room from before the limit.
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Too old', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 6_000 })
    expect(visits(log)).toEqual([])
    expect(log.met('vrchat', 'usr_a')).toBeNull()
    log.enter('vrchat', { instanceId: 'wrld_b:2', worldName: 'Kept', at: 5_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 6_000 })
    expect(worlds(log)).toEqual(['Kept'])
    expect(log.met('vrchat', 'usr_a')).toMatchObject({ times: 1 })
  })

  it('removes visits past the age limit and keeps the one in progress', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Old', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 1_500 })
    log.enter('vrchat', { instanceId: 'wrld_b:2', worldName: 'Newer', at: 5_000 })
    log.enter('vrchat', { instanceId: 'wrld_c:3', worldName: 'Now', at: 9_000 })

    prune(world, log, 10_000)
    expect(worlds(log)).toEqual(['Now'])
    expect(log.met('vrchat', 'usr_a')).toBeNull()

    log.enter('vrchat', { instanceId: 'wrld_d:4', worldName: 'Next', at: 12_000 })
    log.enter('vrchat', { instanceId: 'wrld_e:5', worldName: 'Last', at: 15_000 })
    world.saved.database.pruneInstanceLog(null, 2, [])
    expect(worlds(log)).toEqual(['Last', 'Next'])
  })

  it('removes a visit VRX was closed in the middle of, once it is past the age limit', () => {
    const world = setup()
    const log = world.log()
    log.enter('vrchat', { instanceId: 'wrld_a:1', worldName: 'Left open', at: 1_000 })
    log.join('vrchat', { platformUserId: 'usr_a', displayName: 'Alice', at: 1_500 })
    world.saved.accounts.vrchat = 'vrchat:usr_other'

    const restarted = world.log()
    prune(world, restarted, 500)
    world.saved.accounts.vrchat = VRC
    expect(worlds(restarted)).toEqual(['Left open'])
    prune(world, restarted, 6_000)
    expect(visits(restarted)).toEqual([])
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
    prune(world, log, 6_000)

    // A longer choice, then a restart that reads the game's log again.
    const restarted = world.log()
    replay(restarted)
    expect(worlds(restarted)).toEqual(['Kept'])
    // Each account on its own, and never past the newest room removed.
    expect(world.saved.database.instanceLogFloor(VRC)).toBe(2_000)
    expect(world.saved.database.instanceLogFloor('chilloutvr:me-1')).toBe(1_500)
  })
})
