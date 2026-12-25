import {
  OWN_BIO_MAX_LENGTH,
  OWN_PRONOUNS_MAX_LENGTH,
  OWN_PROFILE_REREAD_MS,
  OWN_PROFILE_SAVE_COOLDOWN_MS,
  OWN_STATUS_TEXT_MAX_LENGTH,
  type OwnProfile,
  type OwnProfileChanges,
  type OwnProfileFailure,
  type OwnProfileResult,
  type SaveOwnProfileResult
} from '@shared/ownProfile'
import type { Platform } from '@shared/types'
import type { OwnProfileAdapter } from './adapters/OwnProfileAdapter'
import { commonFailure } from './adapters/errors'
import { assertRequestLease } from './adapters/RequestLease'
import { WriteGate } from './writePacing'
import { Sessions, type Session } from './sessions'

type OwnProfileLog = (
  message: 'own profile request failed' | 'own profile save denied',
  meta: { platform: Platform; reason: string }
) => void

export interface OwnProfileServiceOptions {
  adapters: Record<Platform, OwnProfileAdapter>
  clock?: () => number
  log?: OwnProfileLog
}

interface Memory {
  profile: OwnProfile | null
  readAt: number | null
  /** One read at a time; a second ask joins the first. */
  reading: Promise<OwnProfileResult> | null
  readonly gate: WriteGate
}

/**
 * Main-owned editing of the signed-in user's own profile. A read follows the
 * editor opening (re-read only once the last answer is 30 s old) and a write
 * follows a Save press. Only fields that differ from the last read go out,
 * one Save per platform at a time, and every attempt, failed or not, starts
 * a 5 s cooldown. Each platform's state belongs to one session lease, so
 * nothing crosses an account boundary. Nothing here runs on a timer.
 */
export class OwnProfileService {
  private readonly sessions: Sessions<OwnProfileAdapter, Memory>
  private readonly clock: () => number
  private readonly log: OwnProfileLog

  constructor(private readonly options: OwnProfileServiceOptions) {
    this.sessions = new Sessions(() => ({
      profile: null,
      readAt: null,
      reading: null,
      gate: new WriteGate(OWN_PROFILE_SAVE_COOLDOWN_MS, this.clock)
    }))
    this.clock = options.clock ?? (() => performance.now())
    this.log = options.log ?? (() => undefined)
  }

  getOwnProfile(platform: Platform): Promise<OwnProfileResult> {
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return Promise.resolve({ ok: false, reason: 'not-authenticated' })
    const { profile, readAt } = session
    if (profile !== null && readAt !== null && this.clock() - readAt < OWN_PROFILE_REREAD_MS) {
      return Promise.resolve({ ok: true, profile })
    }
    return this.sharedRead(session)
  }

  async saveOwnProfile(
    platform: Platform,
    asked: OwnProfileChanges
  ): Promise<SaveOwnProfileResult> {
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return this.denied(platform, 'not-authenticated')
    const { adapter, lease, gate } = session
    const cleaned = cleanChanges(platform, asked)
    if (cleaned === null) return this.denied(platform, 'invalid')
    if (session.reading !== null || gate.isClosed) return this.denied(platform, 'cooldown')
    // Changes are compared with what the platform holds now. A session
    // renewed since the editor opened has no answer yet: read it first.
    const current: OwnProfileResult = session.profile
      ? { ok: true, profile: session.profile }
      : await this.sharedRead(session)
    if (!current.ok) return current
    const changes = onlyChanged(cleaned, current.profile)
    if (Object.keys(changes).length === 0) return current
    try {
      const answered = await gate.run(() => adapter.saveOwnProfile(changes, lease))
      assertRequestLease(lease)
      const profile = answered ?? { ...current.profile, ...changes }
      session.profile = profile
      session.readAt = this.clock()
      return { ok: true, profile }
    } catch (error) {
      // Part of a Save may have gone through (ChilloutVR sends a field per
      // request, VRChat its bio apart from the rest), so the last read no
      // longer says what the platform holds: the next open, and the next
      // Save, read it again before comparing.
      session.profile = null
      session.readAt = null
      return { ok: false, reason: this.failure(platform, error) }
    }
  }

  /** Forget a platform's profile at a sign-out, account change, or dead session. */
  clearPlatform(platform: Platform): void {
    this.sessions.clear(platform)
  }

  /** One read at a time per platform: an open and a Save share it. */
  private sharedRead(session: Session<OwnProfileAdapter, Memory>): Promise<OwnProfileResult> {
    session.reading ??= this.read(session).finally(() => {
      session.reading = null
    })
    return session.reading
  }

  private async read(session: Session<OwnProfileAdapter, Memory>): Promise<OwnProfileResult> {
    const { adapter, lease } = session
    try {
      const profile = await adapter.getOwnProfile(lease)
      assertRequestLease(lease)
      session.profile = profile
      session.readAt = this.clock()
      return { ok: true, profile }
    } catch (error) {
      return { ok: false, reason: this.failure(adapter.platform, error) }
    }
  }

  private failure(platform: Platform, error: unknown): OwnProfileFailure {
    const reason = commonFailure(error) ?? 'unavailable'
    this.log('own profile request failed', { platform, reason })
    return reason
  }

  private denied(
    platform: Platform,
    reason: Exclude<SaveOwnProfileResult, { ok: true }>['reason']
  ): SaveOwnProfileResult {
    this.log('own profile save denied', { platform, reason })
    return { ok: false, reason }
  }
}

const TEXT_LIMITS = {
  bio: OWN_BIO_MAX_LENGTH,
  pronouns: OWN_PRONOUNS_MAX_LENGTH,
  statusText: OWN_STATUS_TEXT_MAX_LENGTH
}

/** The changes as they are sent, or null for what the platform does not take:
 *  too long a text, or a status on ChilloutVR. */
function cleanChanges(platform: Platform, asked: OwnProfileChanges): OwnProfileChanges | null {
  const { status, ...texts } = asked
  const cleaned: OwnProfileChanges = status === undefined ? {} : { status }
  for (const field of ['bio', 'pronouns', 'statusText'] as const) {
    if (texts[field] === undefined) continue
    const text = cleanText(texts[field], field === 'bio')
    if (text.length > TEXT_LIMITS[field]) return null
    cleaned[field] = text
  }
  const hasStatus = cleaned.status !== undefined || cleaned.statusText !== undefined
  return hasStatus && platform !== 'vrchat' ? null : cleaned
}

/** Without control characters and trimmed. Only a bio keeps its line breaks. */
function cleanText(typed: string, keepsLines: boolean): string {
  return (
    typed
      .replace(/\r\n?/g, '\n')
      .replace(/\n+/g, (lines) => (keepsLines ? lines : ' '))
      // eslint-disable-next-line no-control-regex -- removing control characters is the point
      .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
      .trim()
  )
}

function onlyChanged(changes: OwnProfileChanges, current: OwnProfile): OwnProfileChanges {
  return Object.fromEntries(
    Object.entries(changes).filter(
      ([field, value]) => current[field as keyof OwnProfileChanges] !== value
    )
  )
}
