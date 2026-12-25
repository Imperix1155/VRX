import {
  ACCOUNT_NOTE_CHECK_REUSE_MS,
  ACCOUNT_NOTE_WRITE_SPACING_MS,
  accountNoteToSend,
  comparableNote,
  decideAccountNote,
  fitsAccountNote,
  fitsVrxNote,
  readableAccountNote,
  type AccountNoteSyncFailure,
  type AccountNoteSyncMode,
  type AccountNoteSyncResult
} from '@shared/accountNotes'
import type { AccountRevision, AccountSaveResult, Platform } from '@shared/types'
import type { AccountNoteAdapter } from './adapters/AccountNoteAdapter'
import { CommunityDataError } from './adapters/CommunityAdapter'
import { commonFailure, RequestCancelledError } from './adapters/errors'
import { assertRequestLease, type RequestLease } from './adapters/RequestLease'
import { sameRevision, type AccountSession } from './accountSession'
import type { SocialStore } from './socialStore'

type AccountNoteLog = (
  message: 'account note request failed',
  meta: { platform: Platform; kind: 'read' | 'write'; reason: AccountNoteSyncFailure }
) => void

/** A friend's note and the account it belongs to, as the page was shown it. */
export interface NoteTarget {
  platform: Platform
  friendId: string
  revision: AccountRevision
}

export interface AccountNoteRequest extends NoteTarget {
  mode: AccountNoteSyncMode
}

export interface AccountNoteServiceOptions {
  adapters: ReadonlyMap<Platform, AccountNoteAdapter>
  socialStore: Pick<SocialStore, 'read' | 'update'>
  accountSession: Pick<AccountSession, 'resolve'>
  /** Whether the person is on the signed-in user's friends list now. */
  isFriend: (platform: Platform, userId: string) => boolean
  /** Settings → Save notes to my accounts. */
  isEnabled: () => boolean
  clock?: () => number
  sleep?: (ms: number) => Promise<void>
  log?: AccountNoteLog
}

interface SeenAccountNote {
  generation: number
  /** The account copy as the platform sent it. */
  note: string
  at: number
}

/** Bounds what one session remembers about account copies. */
const MAX_SEEN = 500

/**
 * Keeps VRX's friend notes and the copies on the user's own accounts in step.
 * Nothing runs on a timer: a check follows a drawer opening, a save follows a
 * note edit, and keep-mine or use-account follows the user's choice. One call
 * per friend runs at a time, writes on a platform are spaced
 * ACCOUNT_NOTE_WRITE_SPACING_MS apart, and no request is sent twice on its own.
 * VRX never overwrites an account copy it has not just read, so a note changed
 * in the game or on the website is never silently replaced.
 */
export class AccountNoteService {
  private readonly clock: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly log: AccountNoteLog
  private readonly running = new Map<string, Promise<unknown>>()
  private readonly writes = new Map<Platform, Promise<unknown>>()
  private readonly lastWriteAt = new Map<Platform, number>()
  private readonly seen = new Map<string, SeenAccountNote>()

  constructor(private readonly options: AccountNoteServiceOptions) {
    this.clock = options.clock ?? (() => performance.now())
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.log = options.log ?? (() => undefined)
  }

  /** VRX's own copy, null without one. No revision while signed out. */
  read(platform: Platform, friendId: string): { note: string | null; revision?: AccountRevision } {
    const revision = this.options.accountSession.resolve(platform)
    if (revision === null) return { note: null }
    return { note: this.text('notes', { platform, friendId, revision }) || null, revision }
  }

  /** Saves VRX's own copy; an empty note removes it. */
  save(target: NoteTarget, note: string): AccountSaveResult {
    return this.saveText('notes', target, note.trimEnd())
  }

  sync(request: AccountNoteRequest): Promise<AccountNoteSyncResult> {
    const key = `${request.platform}:${request.revision.platformAccountId}:${request.friendId}`
    const previous = this.running.get(key) ?? Promise.resolve()
    const next = previous.then(
      () => this.run(request, key),
      () => this.run(request, key)
    )
    const settled = next.catch(() => undefined)
    this.running.set(key, settled)
    void settled.then(() => {
      if (this.running.get(key) === settled) this.running.delete(key)
    })
    return next
  }

  /** Forget what VRX saw on a platform's account at a sign-out or account change. */
  clearPlatform(platform: Platform): void {
    for (const key of this.seen.keys()) if (key.startsWith(`${platform}:`)) this.seen.delete(key)
  }

  private async run(request: AccountNoteRequest, key: string): Promise<AccountNoteSyncResult> {
    const { platform, friendId, mode } = request
    if (!sameRevision(this.options.accountSession.resolve(platform), request.revision)) {
      return { ok: false, reason: 'stale' }
    }
    const local = this.text('notes', request)
    if (!this.options.isEnabled()) return { ok: true, state: 'off', note: local }
    if (!this.options.isFriend(platform, friendId)) return { ok: false, reason: 'not-friend' }

    const adapter = this.options.adapters.get(platform)
    const lease = adapter?.captureLease()
    if (!adapter || !lease) return { ok: false, reason: 'not-authenticated' }

    const seen = this.seen.get(key)
    const seenNow = seen !== undefined && seen.generation === lease.generation ? seen : undefined

    if (mode === 'use-account') {
      // The user (or the drawer, when only the account changed) takes the copy
      // VRX showed them. Without one there is nothing safe to take: check again.
      if (seenNow === undefined) return this.run({ ...request, mode: 'check' }, key)
      // Taking a copy VRX cannot hold would cut it on the next edit, and that
      // cut copy would go back to the account.
      if (!fitsVrxNote(platform, seenNow.note)) {
        return { ok: true, state: 'account-too-long', note: local }
      }
      const note = readableAccountNote(platform, seenNow.note)
      const saved = this.save(request, note)
      return saved.ok ? this.agree(request, comparableNote(platform, note), note) : saved
    }

    let account: string
    if (
      mode === 'check' &&
      seenNow !== undefined &&
      this.clock() - seenNow.at < ACCOUNT_NOTE_CHECK_REUSE_MS
    ) {
      account = seenNow.note
    } else {
      const read = await this.readAccount(adapter, friendId, lease)
      if (!read.ok) return read
      account = read.note
      this.remember(key, { generation: lease.generation, note: account, at: this.clock() })
    }

    const localForm = comparableNote(platform, local)
    const accountForm = comparableNote(platform, account)
    let decision = decideAccountNote(localForm, accountForm, this.text('noteSync', request))

    if (mode === 'keep-mine') {
      if (seenNow === undefined) return { ok: false, reason: 'stale' }
      // Keep mine replaces only the account copy the user was shown.
      if (comparableNote(platform, seenNow.note) !== accountForm) {
        return {
          ok: true,
          state: 'conflict',
          note: local,
          accountNote: readableAccountNote(platform, account)
        }
      }
      if (decision !== 'in-sync') decision = 'send-local'
    }

    switch (decision) {
      case 'in-sync':
        return this.agree(request, localForm, local)
      case 'take-account':
      case 'conflict':
        if (decision === 'take-account' && !fitsVrxNote(platform, account)) {
          return { ok: true, state: 'account-too-long', note: local }
        }
        return {
          ok: true,
          state: decision === 'take-account' ? 'account-changed' : 'conflict',
          note: local,
          accountNote: readableAccountNote(platform, account)
        }
      case 'send-local': {
        if (!fitsAccountNote(platform, local)) return { ok: true, state: 'too-long', note: local }
        if (mode === 'check') return { ok: true, state: 'local-only', note: local }
        const sent = accountNoteToSend(platform, local)
        const written = await this.writeAccount(adapter, friendId, sent, lease)
        if (written === 'off') return { ok: true, state: 'off', note: local }
        if (!written.ok) return written
        this.remember(key, { generation: lease.generation, note: sent, at: this.clock() })
        return this.agree(request, localForm, local)
      }
    }
  }

  /** Both copies hold the same note now; remember it to see later which one changed. */
  private agree(target: NoteTarget, agreed: string, note: string): AccountNoteSyncResult {
    const saved = this.saveText('noteSync', target, agreed)
    return saved.ok ? { ok: true, state: 'saved', note } : saved
  }

  private text(list: 'notes' | 'noteSync', target: NoteTarget): string {
    const { platform, friendId, revision } = target
    const saved = this.options.socialStore.read(platform, revision.platformAccountId, list)
    return Object.hasOwn(saved, friendId) ? saved[friendId]! : ''
  }

  private saveText(
    list: 'notes' | 'noteSync',
    { platform, friendId, revision }: NoteTarget,
    text: string
  ): AccountSaveResult {
    return this.options.socialStore.update(platform, revision, list, (saved) => {
      const next = { ...saved }
      if (text === '') delete next[friendId]
      else next[friendId] = text
      return next
    })
  }

  private async readAccount(
    adapter: AccountNoteAdapter,
    friendId: string,
    lease: RequestLease
  ): Promise<{ ok: true; note: string } | { ok: false; reason: AccountNoteSyncFailure }> {
    try {
      const note = await adapter.readAccountNote(friendId, lease)
      // A reply that does not say is not an empty note: refuse rather than guess.
      if (note === null) return this.failure(adapter.platform, 'read', 'unavailable')
      return { ok: true, note }
    } catch (error) {
      return this.failure(adapter.platform, 'read', this.reason(error))
    }
  }

  private async writeAccount(
    adapter: AccountNoteAdapter,
    friendId: string,
    note: string,
    lease: RequestLease
  ): Promise<{ ok: true } | { ok: false; reason: AccountNoteSyncFailure } | 'off'> {
    const platform = adapter.platform
    const previous = this.writes.get(platform) ?? Promise.resolve()
    const run = previous.then(async () => {
      const last = this.lastWriteAt.get(platform)
      const wait = last === undefined ? 0 : last + ACCOUNT_NOTE_WRITE_SPACING_MS - this.clock()
      if (wait > 0) await this.sleep(wait)
      assertRequestLease(lease)
      // The user may have turned account notes off while this write waited.
      if (!this.options.isEnabled()) return 'off' as const
      try {
        await adapter.writeAccountNote(friendId, note, lease)
        return 'sent' as const
      } finally {
        this.lastWriteAt.set(platform, this.clock())
      }
    })
    this.writes.set(
      platform,
      run.catch(() => undefined)
    )
    try {
      return (await run) === 'off' ? 'off' : { ok: true }
    } catch (error) {
      return this.failure(platform, 'write', this.reason(error))
    }
  }

  private remember(key: string, value: SeenAccountNote): void {
    this.seen.delete(key)
    this.seen.set(key, value)
    while (this.seen.size > MAX_SEEN) this.seen.delete(this.seen.keys().next().value!)
  }

  private reason(error: unknown): AccountNoteSyncFailure {
    if (error instanceof RequestCancelledError) return 'stale'
    if (error instanceof CommunityDataError) return 'invalid'
    return commonFailure(error) ?? 'unavailable'
  }

  private failure(
    platform: Platform,
    kind: 'read' | 'write',
    reason: AccountNoteSyncFailure
  ): { ok: false; reason: AccountNoteSyncFailure } {
    this.log('account note request failed', { platform, kind, reason })
    return { ok: false, reason }
  }
}
