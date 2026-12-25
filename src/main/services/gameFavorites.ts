import {
  GAME_FAVORITE_FAILURE_BACKOFF_MS,
  GAME_FAVORITE_REFRESH_COOLDOWN_MS,
  GAME_FAVORITE_WORLDS_MAX,
  GAME_FAVORITE_WRITE_SPACING_MS,
  canAddToGroup,
  type GameFavoriteGroup,
  type GameFavoriteKind,
  type GameFavoritesUnavailable,
  type GameFavoriteWriteFailure,
  type GameFavoriteWriteResult
} from '@shared/gameFavorites'
import type { AccountRevision, Platform } from '@shared/types'
import type { ExploreWorldEvidence } from './adapters/ExploreAdapter'
import {
  GameFavoritesDataError,
  isGameFavoriteId,
  type GameFavoriteMembership,
  type GameFavoritesAdapter,
  type GameFavoritesRead,
  type GameFavoriteChange
} from './adapters/GameFavoritesAdapter'
import { CommunityDataError } from './adapters/CommunityAdapter'
import { commonFailure, RequestCancelledError } from './adapters/errors'
import { sameRevision, type AccountSession } from './accountSession'
import { SessionStates, type SessionState } from './sessionStates'
import { WriteLine, type PlannedWrite } from './writePacing'

type GameFavoritesLog = (
  message: 'game favorites request failed',
  meta: { platform: Platform; kind: 'read' | 'write'; reason: string }
) => void

export interface GameFavoritesServiceOptions {
  adapters: ReadonlyMap<Platform, GameFavoritesAdapter>
  accountSession: Pick<AccountSession, 'resolve'>
  /** Whether the person is on the signed-in user's friends list now. */
  isFriend: (platform: Platform, userId: string) => boolean
  /** Settings → Use my game favorites. */
  isEnabled: () => boolean
  clock?: () => number
  sleep?: (ms: number) => Promise<void>
  log?: GameFavoritesLog
}

/** What one platform's favorites look like now, for the IPC layer to publish. */
export interface GameFavoritesView {
  oneGroupPerItem: boolean
  groups: Record<GameFavoriteKind, GameFavoriteGroup[]>
  friends: Record<string, string[]>
  worlds: Record<string, string[]>
  worldEvidence: ExploreWorldEvidence[]
}

export type GameFavoritesGet =
  | { state: 'ready'; view: GameFavoritesView; revision: AccountRevision }
  | { state: GameFavoritesUnavailable }

export interface GameFavoriteWriteRequest {
  platform: Platform
  kind: GameFavoriteKind
  id: string
  groupKey: string
  on: boolean
  revision: AccountRevision
  /** For a world being added: main's own record of it, so Explore can list it. */
  world?: ExploreWorldEvidence
}

type ReadFailure = Exclude<GameFavoritesUnavailable, 'off'>

interface PlatformState extends SessionState {
  /** What the last read found, kept in step with VRX's own writes. */
  read: GameFavoritesRead | null
  /** The last read, and what it failed with, or null when it landed. */
  lastTry: { at: number; failure: ReadFailure | null } | null
  loading: Promise<GameFavoritesGet> | null
}

interface Session {
  adapter: GameFavoritesAdapter
  state: PlatformState
}

/**
 * The favorites in the user's own VRChat and ChilloutVR accounts. Nothing runs
 * on a timer: the first ask after a sign-in reads once, a Refresh press can
 * read again after GAME_FAVORITE_REFRESH_COOLDOWN_MS, and each write follows
 * a press. Reads and writes on a platform go one at a time, so a read never
 * misses a write or undoes one, writes are GAME_FAVORITE_WRITE_SPACING_MS
 * apart, and none is sent twice on its own.
 */
export class GameFavoritesService {
  private readonly clock: () => number
  private readonly log: GameFavoritesLog
  private readonly sessions: SessionStates<GameFavoritesAdapter, PlatformState>
  private readonly line: WriteLine

  constructor(private readonly options: GameFavoritesServiceOptions) {
    this.clock = options.clock ?? (() => performance.now())
    this.log = options.log ?? (() => undefined)
    this.sessions = new SessionStates(options.adapters, (lease) => ({
      lease,
      read: null,
      lastTry: null,
      loading: null
    }))
    this.line = new WriteLine(GAME_FAVORITE_WRITE_SPACING_MS, options.clock, options.sleep)
  }

  async get(platform: Platform, refresh = false): Promise<GameFavoritesGet> {
    if (!this.options.isEnabled()) return { state: 'off' }
    const session = this.sessions.open(platform)
    if (!session) return { state: 'not-authenticated' }
    const { state } = session
    if (state.lastTry !== null) {
      // Counted from the last read, a failed one too, so repeated presses
      // never start a new one each time.
      const readAgainAfter = refresh
        ? GAME_FAVORITE_REFRESH_COOLDOWN_MS
        : state.read === null
          ? GAME_FAVORITE_FAILURE_BACKOFF_MS
          : Infinity
      if (this.clock() - state.lastTry.at < readAgainAfter) return this.answer(session)
    }
    state.loading ??= this.line
      .next(platform, () => this.load(session, refresh))
      .finally(() => (state.loading = null))
    return state.loading
  }

  /**
   * The favorites already loaded for the signed-in account, or null. Never
   * starts a read, so it is safe where nothing may be asked of a platform.
   */
  peek(platform: Platform): GameFavoritesView | null {
    if (!this.options.isEnabled()) return null
    const session = this.sessions.open(platform)
    return session?.state.read ? this.view(session.adapter, session.state.read) : null
  }

  async set(request: GameFavoriteWriteRequest): Promise<GameFavoriteWriteResult> {
    const { platform, kind, id, groupKey, on } = request
    // ChilloutVR friend ids are kept lower-case, as in the roster.
    const itemId = platform === 'chilloutvr' && kind === 'friend' ? id.toLowerCase() : id
    const session = this.sessions.open(platform)
    if (!session) return { ok: false, reason: 'not-authenticated' }
    const { adapter, state } = session
    // Asked again when this press's turn comes: an earlier press for the same
    // item may have changed its groups by then, and a write planned from the
    // older view would repeat or undo it.
    const plan = (): PlannedWrite<GameFavoriteWriteResult> => {
      const no = (reason: GameFavoriteWriteFailure): PlannedWrite<GameFavoriteWriteResult> => ({
        answer: { ok: false, reason }
      })
      if (!this.options.isEnabled()) return no('off')
      if (!sameRevision(this.options.accountSession.resolve(platform), request.revision)) {
        return no('stale')
      }
      if (!isGameFavoriteId(platform, kind, id)) return no('invalid')
      if (kind === 'friend' && !this.options.isFriend(platform, itemId)) return no('not-friend')
      const { read } = state
      if (read === null) return no('stale')
      const view = this.view(adapter, read)
      const group = view.groups[kind].find((g) => g.key === groupKey)
      if (!group) return no('invalid')
      const items = kind === 'friend' ? this.friendsOf(adapter, read) : read.worlds
      const current = items.get(itemId) ?? []
      const keys = current.map((m) => m.key)
      if (on === keys.includes(groupKey)) return { answer: { ok: true, groups: keys } }
      if (on && !canAddToGroup(view, keys, group)) {
        return no(view.oneGroupPerItem && keys.length > 0 ? 'other-group' : 'full')
      }
      const change = { kind, id: itemId, group, on, current, groups: read.groups[kind] }
      return {
        send: async () => {
          const written = await adapter.writeGameFavorite(change, state.lease)
          if (!this.sessions.holds(platform, state)) return { ok: false, reason: 'stale' }
          store(read, change, written, request.world)
          return { ok: true, groups: written.map((m) => m.key) }
        }
      }
    }
    try {
      return await this.line.write(platform, state.lease, plan)
    } catch (error) {
      const reason = writeFailure(error)
      this.log('game favorites request failed', { platform, kind: 'write', reason })
      return { ok: false, reason }
    }
  }

  /** Forget a platform's favorites at a sign-out or account change. */
  clearPlatform(platform: Platform): void {
    this.sessions.clear(platform)
  }

  private async load(session: Session, pressed: boolean): Promise<GameFavoritesGet> {
    const { adapter, state } = session
    try {
      // The first read runs ahead of background name lookups: a star's panel
      // cannot offer the account's groups until it lands.
      state.read = await adapter.readGameFavorites(state.lease, pressed ? 'interactive' : 'default')
      state.lastTry = { at: this.clock(), failure: null }
    } catch (error) {
      const failure = readFailure(error)
      this.log('game favorites request failed', {
        platform: adapter.platform,
        kind: 'read',
        reason: failure
      })
      if (failure === 'not-authenticated') return { state: failure }
      // A failed Refresh keeps the favorites VRX already has.
      state.lastTry = { at: this.clock(), failure }
    }
    return this.answer(session)
  }

  /** What VRX holds now, or why it holds nothing. */
  private answer({ adapter, state }: Session): GameFavoritesGet {
    const revision = this.options.accountSession.resolve(adapter.platform)
    if (revision === null || !this.sessions.holds(adapter.platform, state)) {
      return { state: 'not-authenticated' }
    }
    if (state.read === null) return { state: state.lastTry?.failure ?? 'unavailable' }
    return { state: 'ready', view: this.view(adapter, state.read), revision }
  }

  private view(adapter: GameFavoritesAdapter, read: GameFavoritesRead): GameFavoritesView {
    const friends = this.friendsOf(adapter, read)
    const counts = new Map<string, number>()
    const tally = (map: ReadonlyMap<string, readonly GameFavoriteMembership[]>): void => {
      for (const memberships of map.values()) {
        for (const m of memberships) counts.set(m.key, (counts.get(m.key) ?? 0) + 1)
      }
    }
    tally(friends)
    tally(read.worlds)
    const groups = (kind: GameFavoriteKind): GameFavoriteGroup[] =>
      read.groups[kind].map((g) => ({ ...g, count: counts.get(g.key) ?? 0 }))
    const record = (
      map: ReadonlyMap<string, readonly GameFavoriteMembership[]>
    ): Record<string, string[]> => {
      const out = Object.create(null) as Record<string, string[]>
      for (const [id, memberships] of map) {
        if (memberships.length > 0) out[id] = memberships.map((m) => m.key)
      }
      return out
    }
    return {
      oneGroupPerItem: read.oneGroupPerItem,
      groups: { friend: groups('friend'), world: groups('world') },
      friends: record(friends),
      worlds: record(read.worlds),
      worldEvidence: read.worldEvidence.filter((w) => (read.worlds.get(w.worldId)?.length ?? 0) > 0)
    }
  }

  /** Friend id → the groups holding them. ChilloutVR's come live from the
   *  roster, which knows only the category ids. */
  private friendsOf(
    adapter: GameFavoritesAdapter,
    read: GameFavoritesRead
  ): ReadonlyMap<string, readonly GameFavoriteMembership[]> {
    if (read.friends !== null) return read.friends
    const groups = new Set(read.groups.friend.map((g) => g.key))
    const friends = new Map<string, GameFavoriteMembership[]>()
    for (const [id, categories] of adapter.friendFavoriteGroups?.() ?? []) {
      const known = categories.filter((key) => groups.has(key))
      friends.set(
        id,
        known.map((key) => ({ key, entryId: null }))
      )
    }
    return friends
  }
}

/** Keeps what VRX holds in step with a write that went through. */
function store(
  read: GameFavoritesRead,
  { kind, id, on }: Pick<GameFavoriteChange, 'kind' | 'id' | 'on'>,
  written: GameFavoriteMembership[],
  world: ExploreWorldEvidence | undefined
): void {
  const items = kind === 'friend' ? read.friends : read.worlds
  if (written.length > 0) items?.set(id, written)
  else items?.delete(id)
  if (kind !== 'world' || !on || world?.worldId !== id) return
  if (written.length > 0 && !read.worldEvidence.some((w) => w.worldId === id)) {
    // Newest first in VRX's list, as with its own stars.
    read.worldEvidence.unshift({ ...world })
    read.worldEvidence.splice(GAME_FAVORITE_WORLDS_MAX)
  }
}

function readFailure(error: unknown): ReadFailure {
  if (error instanceof RequestCancelledError) return 'not-authenticated'
  return commonFailure(error) ?? 'unavailable'
}

function writeFailure(error: unknown): GameFavoriteWriteFailure {
  if (error instanceof RequestCancelledError) return 'stale'
  if (error instanceof GameFavoritesDataError || error instanceof CommunityDataError) {
    return 'invalid'
  }
  return commonFailure(error) ?? 'unavailable'
}
