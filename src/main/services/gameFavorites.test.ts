import { beforeEach, describe, expect, it } from 'vitest'
import type { Platform } from '@shared/types'
import {
  GAME_FAVORITE_FAILURE_BACKOFF_MS,
  GAME_FAVORITE_REFRESH_COOLDOWN_MS,
  GAME_FAVORITE_WRITE_SPACING_MS
} from '@shared/gameFavorites'
import { AccountSession } from './accountSession'
import { GameFavoritesService } from './gameFavorites'
import type {
  GameFavoriteChange,
  GameFavoriteMembership,
  GameFavoritesAdapter,
  GameFavoritesRead
} from './adapters/GameFavoritesAdapter'
import type { ExploreWorldEvidence } from './adapters/ExploreAdapter'
import type { RequestLease } from './adapters/RequestLease'
import { RateLimitError } from './adapters/errors'

const ME = 'usr_12345678-1234-1234-1234-123456789abc'
const FRIEND = 'usr_aaaaaaaa-1234-1234-1234-123456789abc'
const OTHER = 'usr_bbbbbbbb-1234-1234-1234-123456789abc'
const OTHER2 = 'usr_eeeeeeee-1234-1234-1234-123456789abc'
const WORLD = 'wrld_4cf554b4-430c-4f8f-b53e-1f294eed230b'

function evidence(worldId: string): ExploreWorldEvidence {
  return {
    platform: 'vrchat',
    worldId,
    name: 'Sky',
    thumbnailUrl: null,
    activity: { state: 'unknown', value: null, source: 'unknown' },
    visibleRoomCount: { state: 'unknown', value: null, source: 'unknown' },
    popularity: null,
    sourceOrder: 0
  }
}

class FakeAdapter implements GameFavoritesAdapter {
  readonly platform: Platform = 'vrchat'
  reads = 0
  writes: GameFavoriteChange[] = []
  readError: Error | null = null
  writeError: Error | null = null
  generation = 1
  signedIn = true
  priorities: Array<string | undefined> = []

  captureLease(): RequestLease | null {
    if (!this.signedIn) return null
    return {
      generation: this.generation,
      signal: new AbortController().signal,
      isCurrent: () => true
    }
  }
  async readGameFavorites(_lease: RequestLease, priority?: string): Promise<GameFavoritesRead> {
    this.reads += 1
    this.priorities.push(priority)
    if (this.readError) throw this.readError
    return {
      oneGroupPerItem: true,
      groups: {
        friend: [
          { key: 'friend:group_0', name: 'Besties', capacity: 2 },
          { key: 'friend:group_1', name: null, capacity: 150 }
        ],
        world: [{ key: 'world:worlds1', name: 'Chill', capacity: 100 }]
      },
      friends: new Map([[OTHER, [{ key: 'friend:group_0', entryId: null }]]]),
      worlds: new Map(),
      worldEvidence: []
    }
  }
  async writeGameFavorite(change: GameFavoriteChange): Promise<GameFavoriteMembership[]> {
    this.writes.push(change)
    if (this.writeError) throw this.writeError
    return change.on ? [{ key: change.group.key, entryId: null }] : []
  }
}

describe('GameFavoritesService', () => {
  let session: AccountSession
  let adapter: FakeAdapter
  let enabled: boolean
  let friends: Set<string>
  let now: number
  let slept: number[]
  let onSleep: () => void
  let service: GameFavoritesService

  function revision(): { platformAccountId: string; epoch: number } {
    const resolution = session.resolve('vrchat')
    if (resolution === null) throw new Error('signed out')
    return { platformAccountId: ME, epoch: resolution.epoch }
  }
  function write(groupKey: string, on: boolean, id = FRIEND): ReturnType<typeof service.set> {
    return service.set({
      platform: 'vrchat',
      kind: 'friend',
      id,
      groupKey,
      on,
      revision: revision()
    })
  }

  beforeEach(() => {
    session = new AccountSession()
    session.setIdentity('vrchat', ME)
    adapter = new FakeAdapter()
    enabled = true
    friends = new Set([FRIEND, OTHER, OTHER2])
    now = 0
    slept = []
    onSleep = () => undefined
    service = new GameFavoritesService({
      adapters: new Map([['vrchat', adapter]]),
      accountSession: session,
      isFriend: (_platform, id) => friends.has(id),
      isEnabled: () => enabled,
      clock: () => now,
      sleep: async (ms) => {
        slept.push(ms)
        now += ms
        onSleep()
      }
    })
  })

  it('reads once per sign-in, ahead of background lookups, and answers from memory after', async () => {
    const first = await service.get('vrchat')
    expect(first.state).toBe('ready')
    if (first.state !== 'ready') return
    expect(first.view.groups.friend.map((g) => g.count)).toEqual([1, 0])
    expect(first.view.friends[OTHER]).toEqual(['friend:group_0'])
    await service.get('vrchat')
    await service.get('vrchat')
    expect(adapter.reads).toBe(1)
    expect(adapter.priorities).toEqual(['default'])
  })

  it('reads again on a Refresh press only after the cooldown', async () => {
    await service.get('vrchat')
    await service.get('vrchat', true)
    expect(adapter.reads).toBe(1)
    now += GAME_FAVORITE_REFRESH_COOLDOWN_MS
    await service.get('vrchat', true)
    expect(adapter.reads).toBe(2)
    expect(adapter.priorities[1]).toBe('interactive')
  })

  it('keeps the Refresh cooldown after a failed Refresh, showing what it had', async () => {
    await service.get('vrchat')
    now += GAME_FAVORITE_REFRESH_COOLDOWN_MS
    adapter.readError = new RateLimitError(1000)
    expect((await service.get('vrchat', true)).state).toBe('ready')
    expect((await service.get('vrchat', true)).state).toBe('ready')
    expect((await service.get('vrchat', true)).state).toBe('ready')
    expect(adapter.reads).toBe(2)
    adapter.readError = null
    now += GAME_FAVORITE_REFRESH_COOLDOWN_MS
    await service.get('vrchat', true)
    expect(adapter.reads).toBe(3)
  })

  it('backs off after a failed read instead of asking again on its own', async () => {
    adapter.readError = new RateLimitError(1000)
    expect(await service.get('vrchat')).toEqual({ state: 'rate-limited' })
    expect(await service.get('vrchat')).toEqual({ state: 'rate-limited' })
    expect(adapter.reads).toBe(1)
    adapter.readError = null
    now += GAME_FAVORITE_FAILURE_BACKOFF_MS
    expect((await service.get('vrchat')).state).toBe('ready')
    expect(adapter.reads).toBe(2)
  })

  it('reads and writes nothing while the setting is off', async () => {
    enabled = false
    expect(await service.get('vrchat')).toEqual({ state: 'off' })
    expect(await write('friend:group_0', true)).toEqual({ ok: false, reason: 'off' })
    expect(adapter.reads + adapter.writes.length).toBe(0)
  })

  it('writes one change per press and spaces writes apart', async () => {
    await service.get('vrchat')
    expect(await write('friend:group_1', true)).toEqual({ ok: true, groups: ['friend:group_1'] })
    expect(await write('friend:group_1', false)).toEqual({ ok: true, groups: [] })
    expect(adapter.writes).toHaveLength(2)
    expect(slept).toEqual([GAME_FAVORITE_WRITE_SPACING_MS])
    // Asking for what is already true sends nothing.
    expect(await write('friend:group_1', false)).toEqual({ ok: true, groups: [] })
    expect(adapter.writes).toHaveLength(2)
  })

  it('answers a second press for the same item from what the first one changed', async () => {
    await service.get('vrchat')
    // Pressed twice before the first write is back (the menu was reopened).
    const first = write('friend:group_1', true)
    const second = write('friend:group_1', true)
    expect(await first).toEqual({ ok: true, groups: ['friend:group_1'] })
    expect(await second).toEqual({ ok: true, groups: ['friend:group_1'] })
    // One request, and the moot press spent no write spacing.
    expect(adapter.writes).toHaveLength(1)
    expect(slept).toEqual([])

    // The same for removing: the second press finds it already gone.
    const remove = write('friend:group_1', false)
    const removeAgain = write('friend:group_1', false)
    expect(await remove).toEqual({ ok: true, groups: [] })
    expect(await removeAgain).toEqual({ ok: true, groups: [] })
    expect(adapter.writes).toHaveLength(2)
  })

  it('sends nothing for someone who left the friends list while the press waited', async () => {
    await service.get('vrchat')
    await write('friend:group_1', true, OTHER2)
    onSleep = () => friends.delete(FRIEND)
    expect(await write('friend:group_1', true)).toEqual({ ok: false, reason: 'not-friend' })
    expect(slept).toEqual([GAME_FAVORITE_WRITE_SPACING_MS])
    expect(adapter.writes.map(({ id }) => id)).toEqual([OTHER2])
  })

  it.each(['read', 'write'] as const)(
    'agrees with the game when a star is pressed while Refresh is out and the %s answers first',
    async (first) => {
      await service.get('vrchat')
      const inGame = new Set<string>()
      const answers: Record<'read' | 'write', Array<() => void>> = { read: [], write: [] }
      const held = (kind: 'read' | 'write'): Promise<void> =>
        new Promise((resolve) => answers[kind].push(resolve))
      const read = adapter.readGameFavorites.bind(adapter)
      const send = adapter.writeGameFavorite.bind(adapter)
      adapter.readGameFavorites = async (lease, priority) => {
        const answer = await read(lease, priority)
        for (const id of inGame) answer.friends?.set(id, [{ key: 'friend:group_1', entryId: null }])
        await held('read')
        return answer
      }
      adapter.writeGameFavorite = async (change) => {
        inGame.add(change.id)
        await held('write')
        return send(change)
      }

      now += GAME_FAVORITE_REFRESH_COOLDOWN_MS
      const refreshed = service.get('vrchat', true)
      const pressed = write('friend:group_1', true)
      const second = first === 'read' ? 'write' : 'read'
      for (let turn = 0; turn < 4; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        ;(answers[first].shift() ?? answers[second].shift())?.()
      }

      await refreshed
      expect(await pressed).toEqual({ ok: true, groups: ['friend:group_1'] })
      expect(service.peek('vrchat')?.friends[FRIEND]).toEqual(['friend:group_1'])
    }
  )

  it('keeps VRChat rules: one group per friend, and a full group refuses', async () => {
    await service.get('vrchat')
    await write('friend:group_1', true)
    expect(await write('friend:group_0', true)).toEqual({ ok: false, reason: 'other-group' })
    friends.add('usr_cccccccc-1234-1234-1234-123456789abc')
    await write('friend:group_0', true, 'usr_cccccccc-1234-1234-1234-123456789abc')
    // Besties holds two: OTHER and the new one.
    friends.add('usr_dddddddd-1234-1234-1234-123456789abc')
    expect(await write('friend:group_0', true, 'usr_dddddddd-1234-1234-1234-123456789abc')).toEqual(
      { ok: false, reason: 'full' }
    )
    expect(adapter.writes).toHaveLength(2)
  })

  it('refuses a stranger, an unknown group, a stale view and a bad id', async () => {
    await service.get('vrchat')
    friends.delete(FRIEND)
    expect(await write('friend:group_0', true)).toEqual({ ok: false, reason: 'not-friend' })
    friends.add(FRIEND)
    expect(await write('friend:nope', true)).toEqual({ ok: false, reason: 'invalid' })
    expect(await write('friend:group_0', true, 'usr_bad/../x')).toEqual({
      ok: false,
      reason: 'invalid'
    })
    expect(
      await service.set({
        platform: 'vrchat',
        kind: 'friend',
        id: FRIEND,
        groupKey: 'friend:group_0',
        on: true,
        revision: { platformAccountId: 'someone-else', epoch: 0 }
      })
    ).toEqual({ ok: false, reason: 'stale' })
    expect(adapter.writes).toHaveLength(0)
  })

  it('needs a read first, and forgets everything at an account boundary', async () => {
    expect(await write('friend:group_0', true)).toEqual({ ok: false, reason: 'stale' })
    await service.get('vrchat')
    service.clearPlatform('vrchat')
    expect(await write('friend:group_0', true)).toEqual({ ok: false, reason: 'stale' })
    expect(adapter.writes).toHaveLength(0)
  })

  it('peeks at what is loaded without ever starting a read', async () => {
    expect(service.peek('vrchat')).toBeNull()
    expect(service.peek('chilloutvr')).toBeNull()
    expect(adapter.reads).toBe(0)

    await service.get('vrchat')
    expect(service.peek('vrchat')?.friends[OTHER]).toEqual(['friend:group_0'])
    expect(service.peek('vrchat')?.groups.friend.map((g) => g.name)).toEqual(['Besties', null])

    enabled = false
    expect(service.peek('vrchat')).toBeNull()
    enabled = true
    adapter.generation += 1
    expect(service.peek('vrchat')).toBeNull()
    await service.get('vrchat')
    adapter.signedIn = false
    expect(service.peek('vrchat')).toBeNull()
    adapter.signedIn = true
    // Signed in again: nothing is loaded until the next ask.
    expect(service.peek('vrchat')).toBeNull()
    expect(adapter.reads).toBe(2)
  })

  it('reports a failed write without resending it', async () => {
    await service.get('vrchat')
    adapter.writeError = new RateLimitError(1000)
    expect(await write('friend:group_1', true)).toEqual({ ok: false, reason: 'rate-limited' })
    expect(adapter.writes).toHaveLength(1)
  })

  it('lists a world it just added, newest first', async () => {
    await service.get('vrchat')
    const result = await service.set({
      platform: 'vrchat',
      kind: 'world',
      id: WORLD,
      groupKey: 'world:worlds1',
      on: true,
      revision: revision(),
      world: evidence(WORLD)
    })
    expect(result).toEqual({ ok: true, groups: ['world:worlds1'] })
    const after = await service.get('vrchat')
    if (after.state !== 'ready') throw new Error('not ready')
    expect(after.view.worldEvidence.map((w) => w.worldId)).toEqual([WORLD])
    expect(after.view.groups.world[0]!.count).toBe(1)
  })
})
