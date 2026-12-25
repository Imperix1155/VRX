import {
  COMMUNITY_CACHE_MS,
  COMMUNITY_SEARCH_COOLDOWN_MS,
  normalizeCommunityQuery,
  type CommunityFailure,
  type CommunityGroup,
  type CommunitySearchResult,
  type CommunityWorld,
  type MyGroupsResult,
  type PersonProfile,
  type PlayersOnlineResult,
  type ProfileGroupsResult,
  type ProfileResult,
  type ProfileWorldsResult,
  type WorldList,
  type WorldListResult,
  type BlockedResult
} from '@shared/community'
import type { ExploreWorld } from '@shared/explore'
import type { Platform } from '@shared/types'
import type {
  CommunityAdapter,
  CommunityList,
  CommunitySearchPage
} from './adapters/CommunityAdapter'
import type { ExploreWorldEvidence } from './adapters/ExploreAdapter'
import { commonFailure } from './adapters/errors'
import { assertRequestLease, isLiveLease } from './adapters/RequestLease'
import { Sessions, type Session } from './sessions'

/** A Refresh press re-reads only an answer at least this old. */
export const COMMUNITY_REFRESH_MIN_MS = 30_000
/** Bounds on what one session remembers per platform. */
const MAX_PROFILES = 50
const MAX_SEARCHES = 20
const MAX_KNOWN_PEOPLE = 500

type CommunityLog = (
  message: 'community request failed',
  meta: { platform: Platform; kind: ReadKind; reason: CommunityFailure }
) => void

type ReadKind =
  | 'profile'
  | 'profile-worlds'
  | 'profile-groups'
  | 'blocked'
  | 'search'
  | 'world-list'
  | 'players-online'
  | 'my-groups'

export interface CommunityServiceOptions {
  adapters: Record<Platform, CommunityAdapter>
  /** Explore issues the world references (`ExploreService.adoptWorlds`). */
  adoptWorlds: (platform: Platform, evidence: readonly ExploreWorldEvidence[]) => ExploreWorld[]
  /** Whether the person is on the signed-in user's friends list now. */
  isFriend: (platform: Platform, userId: string) => boolean
  clock?: () => number
  wallClock?: () => number
  log?: CommunityLog
}

interface Cached<T> {
  value: T
  at: number
}

interface Memory {
  profiles: Map<string, Cached<PersonProfile | null>>
  profileWorlds: Map<string, Cached<CommunityList<CommunityWorld>>>
  profileGroups: Map<string, Cached<CommunityList<CommunityGroup>>>
  searches: Map<string, Cached<CommunitySearchPage>>
  lists: Map<WorldList, Cached<ExploreWorldEvidence[]>>
  myGroups: Map<'mine', Cached<CommunityList<CommunityGroup>>>
  playersOnline: Map<'count', Cached<{ count: number; checkedAt: number }>>
  /** One read per key at a time; a second ask joins the first. */
  pending: Map<string, Promise<unknown>>
  /** People VRX showed this session, by a search or their profile. */
  known: Set<string>
  lastSearchAt: number | null
}

type CommunitySession = Session<CommunityAdapter, Memory>

/**
 * Main-owned, read-only community lookups. Nothing here runs on a timer:
 * every read follows a page opening, a press, or a typed search, and answers
 * are reused for COMMUNITY_CACHE_MS so moving between pages adds no requests.
 * Each platform's memory belongs to one session lease, so an answer never
 * crosses an account boundary. Profiles are read only for friends and for
 * people VRX showed this session, so the renderer cannot walk arbitrary accounts.
 * Searches are spaced COMMUNITY_SEARCH_COOLDOWN_MS apart per platform.
 */
export class CommunityService {
  private readonly sessions = new Sessions<CommunityAdapter, Memory>(() => ({
    profiles: new Map(),
    profileWorlds: new Map(),
    profileGroups: new Map(),
    searches: new Map(),
    lists: new Map(),
    myGroups: new Map(),
    playersOnline: new Map(),
    pending: new Map(),
    known: new Set(),
    lastSearchAt: null
  }))
  private readonly clock: () => number
  private readonly wallClock: () => number
  private readonly log: CommunityLog

  constructor(private readonly options: CommunityServiceOptions) {
    this.clock = options.clock ?? (() => performance.now())
    this.wallClock = options.wallClock ?? Date.now
    this.log = options.log ?? (() => undefined)
  }

  async getProfile(platform: Platform, userId: string): Promise<ProfileResult> {
    const target = this.person(platform, userId)
    if (!target.ok) return target
    const { session } = target
    const { adapter, lease } = session
    try {
      const profile = await this.read(
        session,
        session.profiles,
        `profile:${userId}`,
        userId,
        MAX_PROFILES,
        false,
        () => adapter.getProfile(userId, lease)
      )
      return profile ? { ok: true, profile } : { ok: false, reason: 'not-found' }
    } catch (error) {
      return { ok: false, reason: this.failure(platform, 'profile', error) }
    }
  }

  async getProfileWorlds(platform: Platform, userId: string): Promise<ProfileWorldsResult> {
    const target = this.person(platform, userId)
    if (!target.ok) return target
    const { session } = target
    const { adapter, lease } = session
    try {
      const list = await this.read(
        session,
        session.profileWorlds,
        `profile-worlds:${userId}`,
        userId,
        MAX_PROFILES,
        false,
        () => adapter.getProfileWorlds(userId, lease)
      )
      return { ok: true, worlds: list.items, complete: list.complete }
    } catch (error) {
      return { ok: false, reason: this.failure(platform, 'profile-worlds', error) }
    }
  }

  async getProfileGroups(platform: Platform, userId: string): Promise<ProfileGroupsResult> {
    const target = this.person(platform, userId)
    if (!target.ok) return target
    const { session } = target
    const { adapter, lease } = session
    try {
      const list = await this.read(
        session,
        session.profileGroups,
        `profile-groups:${userId}`,
        userId,
        MAX_PROFILES,
        false,
        () => adapter.getProfileGroups(userId, lease)
      )
      return { ok: true, groups: list.items, complete: list.complete }
    } catch (error) {
      return { ok: false, reason: this.failure(platform, 'profile-groups', error) }
    }
  }

  /**
   * Asked anew each time: the window keeps the answer, and one read by the
   * adapter serves every question that follows soon. The answer is a convenience,
   * not a gate. When the platform won't say, the profile's options stay and say
   * so; only a sign-out or a slow-down is a failure.
   */
  async getBlocked(platform: Platform, userId: string): Promise<BlockedResult> {
    const target = this.person(platform, userId)
    if (!target.ok) return target
    const { session } = target
    const { adapter, lease } = session
    try {
      const blocked = await adapter.getBlocked(userId, lease)
      assertRequestLease(lease)
      return { ok: true, blocked }
    } catch (error) {
      const reason = this.failure(platform, 'blocked', error)
      return reason === 'unavailable' ? { ok: true, blocked: null } : { ok: false, reason }
    }
  }

  async search(platform: Platform, text: string): Promise<CommunitySearchResult> {
    const query = normalizeCommunityQuery(text)
    if (query === null) return { ok: false, reason: 'invalid-query' }
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return { ok: false, reason: 'not-authenticated' }
    const { adapter, lease } = session
    const key = query.toLowerCase()
    const pendingKey = `search:${key}`
    if (!this.fresh(session.searches.get(key)) && !session.pending.has(pendingKey)) {
      const now = this.clock()
      const { lastSearchAt } = session
      if (lastSearchAt !== null && now - lastSearchAt < COMMUNITY_SEARCH_COOLDOWN_MS) {
        return { ok: false, reason: 'cooldown' }
      }
      session.lastSearchAt = now
    }
    try {
      const page = await this.read(
        session,
        session.searches,
        pendingKey,
        key,
        MAX_SEARCHES,
        false,
        () => adapter.search(query, lease)
      )
      if (!isLiveLease(lease)) return { ok: false, reason: 'not-authenticated' }
      for (const person of page.people) this.remember(session, person.userId)
      return {
        ok: true,
        platform,
        query,
        people: page.people,
        worlds: this.options.adoptWorlds(platform, page.worlds)
      }
    } catch (error) {
      return { ok: false, reason: this.failure(platform, 'search', error) }
    }
  }

  async getWorldList(
    platform: Platform,
    list: WorldList,
    refresh = false
  ): Promise<WorldListResult> {
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return { ok: false, reason: 'not-authenticated' }
    const { adapter, lease } = session
    try {
      const evidence = await this.read(
        session,
        session.lists,
        `world-list:${list}`,
        list,
        2,
        refresh,
        () => adapter.getWorldList(list, lease)
      )
      if (!isLiveLease(lease)) return { ok: false, reason: 'not-authenticated' }
      return { ok: true, platform, list, worlds: this.options.adoptWorlds(platform, evidence) }
    } catch (error) {
      return { ok: false, reason: this.failure(platform, 'world-list', error) }
    }
  }

  async getPlayersOnline(platform: Platform): Promise<PlayersOnlineResult> {
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return { ok: false, reason: 'not-authenticated' }
    const { adapter, lease } = session
    try {
      const value = await this.read(
        session,
        session.playersOnline,
        'players-online',
        'count',
        1,
        false,
        async () => {
          const count = await adapter.getPlayersOnline(lease)
          // A reply without a count is not cached as zero.
          if (count === null) throw new Error('No player count')
          return { count, checkedAt: this.wallClock() }
        }
      )
      return { ok: true, platform, ...value }
    } catch (error) {
      return { ok: false, reason: this.failure(platform, 'players-online', error) }
    }
  }

  async getMyGroups(platform: Platform, refresh = false): Promise<MyGroupsResult> {
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return { ok: false, reason: 'not-authenticated' }
    const { adapter, lease } = session
    try {
      const list = await this.read(session, session.myGroups, 'my-groups', 'mine', 1, refresh, () =>
        adapter.getMyGroups(lease)
      )
      return { ok: true, platform, groups: list.items, complete: list.complete }
    } catch (error) {
      return { ok: false, reason: this.failure(platform, 'my-groups', error) }
    }
  }

  /** A friend, or someone VRX showed during this session. */
  knowsPerson(platform: Platform, userId: string): boolean {
    return this.person(platform, userId).ok
  }

  /** Forget a platform's answers at a sign-out, account change, or dead session. */
  clearPlatform(platform: Platform): void {
    this.sessions.clear(platform)
  }

  private person(
    platform: Platform,
    userId: string
  ):
    | { ok: true; session: CommunitySession }
    | { ok: false; reason: 'not-authenticated' | 'unknown-person' } {
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return { ok: false, reason: 'not-authenticated' }
    const isKnown = session.known.has(userId) || this.options.isFriend(platform, userId)
    if (!isKnown) return { ok: false, reason: 'unknown-person' }
    // Someone unfriended from their profile stays reachable there.
    this.remember(session, userId)
    return { ok: true, session }
  }

  private remember({ known }: CommunitySession, userId: string): void {
    known.delete(userId)
    known.add(userId)
    while (known.size > MAX_KNOWN_PEOPLE) known.delete(known.values().next().value!)
  }

  private async read<K, T>(
    { pending, lease }: CommunitySession,
    cache: Map<K, Cached<T>>,
    pendingKey: string,
    key: K,
    max: number,
    refresh: boolean,
    load: () => Promise<T>
  ): Promise<T> {
    const cached = cache.get(key)
    if (
      cached &&
      this.fresh(cached) &&
      !(refresh && this.clock() - cached.at >= COMMUNITY_REFRESH_MIN_MS)
    ) {
      return cached.value
    }
    const running = pending.get(pendingKey) as Promise<T> | undefined
    if (running) return running
    const started = (async () => {
      const value = await load()
      assertRequestLease(lease)
      cache.delete(key)
      cache.set(key, { value, at: this.clock() })
      while (cache.size > max) cache.delete(cache.keys().next().value!)
      return value
    })().finally(() => {
      if (pending.get(pendingKey) === started) pending.delete(pendingKey)
    })
    pending.set(pendingKey, started)
    return started
  }

  private fresh<T>(cached: Cached<T> | undefined): cached is Cached<T> {
    return cached !== undefined && this.clock() - cached.at < COMMUNITY_CACHE_MS
  }

  private failure(platform: Platform, kind: ReadKind, error: unknown): CommunityFailure {
    const reason = commonFailure(error) ?? 'unavailable'
    this.log('community request failed', { platform, kind, reason })
    return reason
  }
}
