import {
  COMMUNITY_CACHE_MS,
  COMMUNITY_SEARCH_COOLDOWN_MS,
  normalizeCommunityQuery,
  type BlockedResult,
  type CommunityFailure,
  type CommunitySearchResult,
  type MyGroupsResult,
  type PlayersOnlineResult,
  type ProfileGroupsResult,
  type ProfileResult,
  type ProfileWorldsResult,
  type WorldList,
  type WorldListResult
} from '@shared/community'
import type { ExploreWorld } from '@shared/explore'
import type { Platform } from '@shared/types'
import type { CommunityAdapter } from './adapters/CommunityAdapter'
import type { ExploreWorldEvidence } from './adapters/ExploreAdapter'
import { commonFailure } from './adapters/errors'
import { SharedReads } from './adapters/SharedReads'
import { Sessions, type Session } from './sessions'

/** A Refresh press re-reads only an answer at least this old. */
export const COMMUNITY_REFRESH_MIN_MS = 30_000
/** Most people one session remembers having shown. */
const MAX_KNOWN_PEOPLE = 500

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
  log?: (
    message: 'community request failed',
    meta: { platform: Platform; kind: ReadKind; reason: CommunityFailure }
  ) => void
}

interface Memory {
  /** What was read, each for `COMMUNITY_CACHE_MS`. */
  reads: SharedReads
  /** People VRX showed this session, by a search or their profile. */
  known: Set<string>
  lastSearchAt: number
}

type CommunitySession = Session<CommunityAdapter, Memory>
type Read<Answer> = { ok: true; answer: Answer } | { ok: false; reason: CommunityFailure }

const NOBODY = { ok: false, reason: 'not-authenticated' } as const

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
  private readonly sessions: Sessions<CommunityAdapter, Memory>
  private readonly clock: () => number

  constructor(private readonly options: CommunityServiceOptions) {
    this.clock = options.clock ?? (() => performance.now())
    this.sessions = new Sessions(() => ({
      reads: new SharedReads(COMMUNITY_CACHE_MS, this.clock),
      known: new Set(),
      lastSearchAt: -Infinity
    }))
  }

  async getProfile(platform: Platform, userId: string): Promise<ProfileResult> {
    const session = this.withPerson(platform, userId)
    if ('reason' in session) return session
    const { adapter, lease } = session
    const read = await this.read(session, 'profile', userId, () =>
      adapter.getProfile(userId, lease)
    )
    if (!read.ok) return read
    return read.answer ? { ok: true, profile: read.answer } : { ok: false, reason: 'not-found' }
  }

  async getProfileWorlds(platform: Platform, userId: string): Promise<ProfileWorldsResult> {
    const session = this.withPerson(platform, userId)
    if ('reason' in session) return session
    const { adapter, lease } = session
    const read = await this.read(session, 'profile-worlds', userId, () =>
      adapter.getProfileWorlds(userId, lease)
    )
    if (!read.ok) return read
    return { ok: true, worlds: read.answer.items, complete: read.answer.complete }
  }

  async getProfileGroups(platform: Platform, userId: string): Promise<ProfileGroupsResult> {
    const session = this.withPerson(platform, userId)
    if ('reason' in session) return session
    const { adapter, lease } = session
    const read = await this.read(session, 'profile-groups', userId, () =>
      adapter.getProfileGroups(userId, lease)
    )
    if (!read.ok) return read
    return { ok: true, groups: read.answer.items, complete: read.answer.complete }
  }

  /**
   * Asked anew each time: the window keeps the answer, and one read by the
   * adapter serves every question that follows soon. The answer is a convenience,
   * not a gate. When the platform won't say, the profile's options stay and say
   * so; only a sign-out or a slow-down is a failure.
   */
  async getBlocked(platform: Platform, userId: string): Promise<BlockedResult> {
    const session = this.withPerson(platform, userId)
    if ('reason' in session) return session
    const { adapter, lease } = session
    const read = await this.settled(platform, 'blocked', adapter.getBlocked(userId, lease))
    if (read.ok) return { ok: true, blocked: read.answer }
    return read.reason === 'unavailable' ? { ok: true, blocked: null } : read
  }

  async search(platform: Platform, text: string): Promise<CommunitySearchResult> {
    const query = normalizeCommunityQuery(text)
    if (query === null) return { ok: false, reason: 'invalid-query' }
    const session = this.open(platform)
    if (!session) return NOBODY
    const { adapter, lease, reads } = session
    const detail = query.toLowerCase()
    if (!reads.has(keyOf('search', detail))) {
      const now = this.clock()
      if (now - session.lastSearchAt < COMMUNITY_SEARCH_COOLDOWN_MS) {
        return { ok: false, reason: 'cooldown' }
      }
      session.lastSearchAt = now
    }
    const read = await this.read(session, 'search', detail, () => adapter.search(query, lease))
    if (!read.ok) return read
    const { people, worlds } = read.answer
    for (const person of people) remember(session, person.userId)
    return {
      ok: true,
      platform,
      query,
      people,
      worlds: this.options.adoptWorlds(platform, worlds)
    }
  }

  async getWorldList(
    platform: Platform,
    list: WorldList,
    refresh = false
  ): Promise<WorldListResult> {
    const session = this.open(platform)
    if (!session) return NOBODY
    const { adapter, lease } = session
    const load = (): Promise<ExploreWorldEvidence[]> => adapter.getWorldList(list, lease)
    const read = await this.read(session, 'world-list', list, load, refresh)
    if (!read.ok) return read
    return { ok: true, platform, list, worlds: this.options.adoptWorlds(platform, read.answer) }
  }

  async getPlayersOnline(platform: Platform): Promise<PlayersOnlineResult> {
    const session = this.open(platform)
    if (!session) return NOBODY
    const { adapter, lease } = session
    const read = await this.read(session, 'players-online', '', async () => {
      const count = await adapter.getPlayersOnline(lease)
      return { count, checkedAt: (this.options.wallClock ?? Date.now)() }
    })
    return read.ok ? { ok: true, platform, ...read.answer } : read
  }

  async getMyGroups(platform: Platform, refresh = false): Promise<MyGroupsResult> {
    const session = this.open(platform)
    if (!session) return NOBODY
    const { adapter, lease } = session
    const read = await this.read(
      session,
      'my-groups',
      '',
      () => adapter.getMyGroups(lease),
      refresh
    )
    if (!read.ok) return read
    return { ok: true, platform, groups: read.answer.items, complete: read.answer.complete }
  }

  /** A friend, or someone VRX showed during this session. */
  knowsPerson(platform: Platform, userId: string): boolean {
    return !('reason' in this.withPerson(platform, userId))
  }

  /** Forget a platform's answers at a sign-out, account change, or dead session. */
  clearPlatform(platform: Platform): void {
    this.sessions.clear(platform)
  }

  private open(platform: Platform): CommunitySession | null {
    return this.sessions.open(this.options.adapters[platform])
  }

  /** The session, when it may ask about this person. */
  private withPerson(
    platform: Platform,
    userId: string
  ): CommunitySession | { ok: false; reason: 'not-authenticated' | 'unknown-person' } {
    const session = this.open(platform)
    if (!session) return NOBODY
    const isKnown = session.known.has(userId) || this.options.isFriend(platform, userId)
    if (!isKnown) return { ok: false, reason: 'unknown-person' }
    // Someone unfriended from their profile stays reachable there.
    remember(session, userId)
    return session
  }

  /** What `load` answers, or did within the last minutes. */
  private read<Answer>(
    { adapter, reads }: CommunitySession,
    kind: ReadKind,
    detail: string,
    load: () => Promise<Answer>,
    refresh = false
  ): Promise<Read<Answer>> {
    const maxAgeMs = refresh ? COMMUNITY_REFRESH_MIN_MS : undefined
    const answer = reads.shared(keyOf(kind, detail), load, maxAgeMs) as Promise<Answer>
    return this.settled(adapter.platform, kind, answer)
  }

  private async settled<Answer>(
    platform: Platform,
    kind: ReadKind,
    answer: Promise<Answer>
  ): Promise<Read<Answer>> {
    try {
      return { ok: true, answer: await answer }
    } catch (error) {
      const reason = commonFailure(error) ?? 'unavailable'
      this.options.log?.('community request failed', { platform, kind, reason })
      return { ok: false, reason }
    }
  }
}

function keyOf(kind: ReadKind, detail: string): string {
  return `${kind}:${detail}`
}

function remember({ known }: Memory, userId: string): void {
  known.delete(userId)
  known.add(userId)
  if (known.size > MAX_KNOWN_PEOPLE) known.delete(known.values().next().value!)
}
