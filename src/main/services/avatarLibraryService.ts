import {
  AVATAR_SWITCH_COOLDOWN_MS,
  type AvatarDetailsResult,
  type AvatarItem,
  type AvatarLibraryFailure,
  type AvatarLibraryResult,
  type AvatarSwitchResult,
  type CurrentAvatarResult
} from '@shared/avatarLibrary'
import type { Platform } from '@shared/types'
import type { AvatarLibraryAdapter } from './adapters/AvatarLibraryAdapter'
import { byNewestChange } from './adapters/avatarItemFields'
import { commonFailure } from './adapters/errors'
import { assertRequestLease } from './adapters/RequestLease'
import { WriteGate } from './writePacing'
import { isAvatarId } from '@shared/platformIds'
import { Sessions, type Session } from './sessions'

type AvatarLog = (
  message: 'avatar library request failed' | 'avatar switch denied',
  meta: { platform: Platform; reason: string }
) => void

export interface AvatarLibraryServiceOptions {
  adapters: Record<Platform, AvatarLibraryAdapter>
  clock?: () => number
  log?: AvatarLog
}

interface Memory {
  /** Avatars main listed for this session: the only ones a switch may name. */
  known: Map<string, AvatarItem>
  /** Fuller records read on demand (ChilloutVR lists carry no dates). */
  details: Map<string, AvatarItem>
  listing: Promise<AvatarLibraryResult> | null
  /** A read for this session finished, so `known` reflects the platform. */
  listed: boolean
  /** `whenListed` already started its one read for this session. */
  implicitRead: boolean
  /** A read of only the worn avatar on its way. */
  wearing: Promise<CurrentAvatarResult> | null
  readonly gate: WriteGate
}

type AvatarSession = Session<AvatarLibraryAdapter, Memory>

/**
 * Main-owned avatar library. Reads run only when the renderer asks (the
 * Avatars page opening or a Refresh press); nothing here runs on a timer.
 * Each platform's state belongs to one session lease, so a reply or a switch
 * can never cross an account boundary, and the renderer can only switch to an
 * avatar main itself listed for the current session. One switch per platform
 * runs at a time, and every attempt, failed or not, starts
 * `AVATAR_SWITCH_COOLDOWN_MS`.
 */
export class AvatarLibraryService {
  private readonly sessions: Sessions<AvatarLibraryAdapter, Memory>
  private readonly clock: () => number
  private readonly log: AvatarLog

  constructor(private readonly options: AvatarLibraryServiceOptions) {
    this.sessions = new Sessions(() => ({
      known: new Map(),
      details: new Map(),
      listing: null,
      listed: false,
      implicitRead: false,
      wearing: null,
      gate: new WriteGate(AVATAR_SWITCH_COOLDOWN_MS, this.clock)
    }))
    this.clock = options.clock ?? (() => performance.now())
    this.log = options.log ?? (() => undefined)
  }

  getLibrary(platform: Platform): Promise<AvatarLibraryResult> {
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return Promise.resolve({ ok: false, reason: 'not-authenticated' })
    return this.list(session)
  }

  /**
   * Only the avatar the user wears, one request a read: the Dashboard's "Wearing
   * now". It is read anew each time, and adds nothing a switch may name.
   */
  getCurrent(platform: Platform): Promise<CurrentAvatarResult> {
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return Promise.resolve({ ok: false, reason: 'not-authenticated' })
    session.wearing ??= this.readCurrent(session).finally(() => {
      session.wearing = null
    })
    return session.wearing
  }

  async getDetails(platform: Platform, avatarId: string): Promise<AvatarDetailsResult> {
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return { ok: false, reason: 'not-authenticated' }
    const { adapter, lease, details } = session
    const id = normalizeId(platform, avatarId)
    if (id !== null) await this.whenListed(session, id)
    const known = id === null ? undefined : session.known.get(id)
    if (id === null || !known) return { ok: false, reason: 'unknown-avatar' }
    const cached = details.get(id)
    if (cached) return { ok: true, avatar: cached }
    // VRChat lists already carry every field the details panel shows.
    if (hasDetails(known)) return { ok: true, avatar: known }
    try {
      const fetched = await adapter.getAvatarDetails(id, lease)
      assertRequestLease(lease)
      if (!fetched) return { ok: false, reason: 'unavailable' }
      const avatar: AvatarItem = {
        ...fetched,
        imageUrl: fetched.imageUrl ?? known.imageUrl,
        authorName: fetched.authorName ?? known.authorName,
        description: fetched.description ?? known.description
      }
      details.set(id, avatar)
      return { ok: true, avatar }
    } catch (error) {
      return { ok: false, reason: this.failure(platform, error) }
    }
  }

  async switchAvatar(platform: Platform, avatarId: string): Promise<AvatarSwitchResult> {
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return this.denied(platform, 'not-authenticated')
    const { adapter, lease, gate } = session
    const id = normalizeId(platform, avatarId)
    if (id !== null) await this.whenListed(session, id)
    if (id === null || !session.known.has(id)) return this.denied(platform, 'unknown-avatar')
    if (gate.isClosed) return this.denied(platform, 'cooldown')
    try {
      await gate.run(() => adapter.switchAvatar(id, lease))
      assertRequestLease(lease)
      return { ok: true }
    } catch (error) {
      const reason = this.failure(platform, error)
      return this.denied(
        platform,
        reason === 'unavailable' ? 'switch-failed' : reason,
        // `failure` already logged it.
        false
      )
    }
  }

  /** Forget a platform's avatars at a sign-out, account change, or dead session. */
  clearPlatform(platform: Platform): void {
    this.sessions.clear(platform)
  }

  private list(session: AvatarSession): Promise<AvatarLibraryResult> {
    session.listing ??= this.readLibrary(session).finally(() => {
      session.listing = null
    })
    return session.listing
  }

  /**
   * The renderer keeps a loaded library for the whole session and shows it
   * while a fresh read runs, so a Wear press or a details open can name an
   * avatar before this session's list has come back (or after a session
   * renewal started a new one). Wait for that read instead of refusing; when
   * none has run yet, run the one read the page would have made anyway. At
   * most one such read per session, whatever its outcome: afterwards an
   * unlisted ID is refused at once, so a bad ID can never trigger repeated
   * reads.
   */
  private async whenListed(session: AvatarSession, id: string): Promise<void> {
    if (session.known.has(id)) return
    if (session.listing !== null) {
      await session.listing
      return
    }
    if (session.listed || session.implicitRead) return
    session.implicitRead = true
    await this.list(session)
  }

  private async readLibrary(session: AvatarSession): Promise<AvatarLibraryResult> {
    const { adapter, lease } = session
    const { platform } = adapter
    try {
      // The worn-avatar read queues beside the list instead of after its last
      // page. Both share the platform's one-request-per-second line, so this
      // only saves the wait for a reply, never sends anything sooner.
      const currentRead = adapter.getCurrentAvatar(lease).then(
        (avatar) => ({ ok: true as const, avatar }),
        (error: unknown) => ({ ok: false as const, error })
      )
      const own = await adapter.getOwnAvatars(lease)
      const currentResult = await currentRead
      let current: AvatarItem | null = null
      if (currentResult.ok) {
        current = currentResult.avatar
      } else {
        // The list is still useful without the worn avatar; a sign-in or
        // rate-limit failure is not, so those end the whole read.
        if (commonFailure(currentResult.error) !== null) throw currentResult.error
        this.log('avatar library request failed', { platform, reason: 'current-avatar' })
      }
      assertRequestLease(lease)
      const avatars = byNewestChange(own.avatars)
      const owned = new Map(avatars.map((avatar) => [avatar.avatarId, avatar]))
      // The worn avatar may be someone else's public one; it is still a valid
      // switch target, so it joins the known set. An owned record wins: it
      // carries more fields than the current-avatar reply.
      const worn = current ? (owned.get(current.avatarId) ?? current) : null
      session.known = new Map(owned)
      if (worn) session.known.set(worn.avatarId, worn)
      session.listed = true
      return { ok: true, platform, avatars, complete: own.complete, current: worn }
    } catch (error) {
      return { ok: false, reason: this.failure(platform, error) }
    }
  }

  private async readCurrent({ adapter, lease }: AvatarSession): Promise<CurrentAvatarResult> {
    const { platform } = adapter
    try {
      const current = await adapter.getCurrentAvatar(lease)
      assertRequestLease(lease)
      return { ok: true, platform, current }
    } catch (error) {
      return { ok: false, reason: this.failure(platform, error) }
    }
  }

  private failure(platform: Platform, error: unknown): AvatarLibraryFailure {
    const reason = commonFailure(error) ?? 'unavailable'
    this.log('avatar library request failed', { platform, reason })
    return reason
  }

  private denied(
    platform: Platform,
    reason: Exclude<AvatarSwitchResult, { ok: true }>['reason'],
    log = true
  ): AvatarSwitchResult {
    if (log) this.log('avatar switch denied', { platform, reason })
    return { ok: false, reason }
  }
}

function normalizeId(platform: Platform, avatarId: string): string | null {
  if (!isAvatarId(platform, avatarId)) return null
  // ChilloutVR GUIDs compare case-insensitively; VRChat IDs are kept as sent.
  return platform === 'chilloutvr' ? avatarId.toLowerCase() : avatarId
}

function hasDetails(avatar: AvatarItem): boolean {
  return avatar.createdAt !== null || avatar.updatedAt !== null || avatar.visibility !== null
}
