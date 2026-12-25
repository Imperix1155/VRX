/**
 * What the two platforms have in common: one account, one line of requests and
 * one live connection.
 *
 * The account's *key* is what a platform gives out for a sign-in and wants to see
 * with every request: VRChat's cookies, ChilloutVR's name and access key. VRX
 * saves it encrypted. One saved by an earlier run is shown to the platform
 * before anything may use it, and saved again, since ChilloutVR may answer with
 * a new one.
 *
 * A *session* lasts from there until a sign-out, another account or a refusal.
 * Its lease is a signal that fires the moment it ends (`LeasedAdapter`).
 *
 * A request goes out once. When the platform asks VRX to slow down, everything
 * waits as long as it says, and after three failures in a row a minute. That
 * second pause is not for sign-ins: they find out whether the key still works.
 */
import { API_TIMEOUT_MS } from '@shared/constants'
import {
  CREDENTIAL_PERSISTENCE_FAILED,
  SESSION_IMPORT_NOT_FOUND,
  SESSION_IMPORT_REJECTED,
  type AdapterEvent,
  type AuthState,
  type AuthStatus,
  type Credentials,
  type InstanceInfo,
  type JoinMode,
  type LoginResult,
  type Platform,
  type TwoFactorMethod
} from '@shared/types'
import type { ApiAdmissionController, RequestPriority } from './ApiAdmissionController'
import { hasUnsafeCredentialCharacters } from './credentialValidation'
import {
  AuthError,
  HttpStatusError,
  NetworkError,
  PlatformDataError,
  RateLimitError,
  RequestsPausedError,
  signInFailure,
  throwIfCancelled
} from './errors'
import type { FriendRoster, IPlatformAdapter, Unsubscribe } from './IPlatformAdapter'
import type { PipelineDeps, ReconnectingPipeline } from './ReconnectingPipeline'

/** Where the account's key is kept between runs: main's encrypted file (`credentials.ts`). */
export interface CredentialStore {
  load(): string | undefined
  save(key: string): void
  /** Throws when the key could not be removed. */
  delete(): void
}

/** What an adapter tells the rest of the app, besides its events. */
export interface AccountWiring {
  log: (level: 'info' | 'warn' | 'debug', message: string, meta?: unknown) => void
  /**
   * The account signed in now, once its key is saved, or null when nobody is
   * any more. What the adapter held for the account before is gone by then.
   */
  onIdentity: (accountId: string | null) => void
}

/** What someone signs in with: what they typed, or a key they already have. */
export type SignIn<Key> = { username: string; password: string } | { key: Key }

export interface Accepted<Key> {
  is: 'accepted'
  key: Key
  accountId: string
  displayName: string
  /** Passes on what else the answer said, once they are signed in. */
  onOpen?: () => void
}

/** What a platform says to a sign-in. */
export type SignInAnswer<Key> =
  Accepted<Key> | { is: 'half'; key: Key; needsCode: TwoFactorMethod } | { is: 'refused' }

export interface RequestOptions {
  signal: AbortSignal
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /** A form is sent as it is, anything else as JSON. */
  body?: unknown
  /** What the user waits for goes first, names and pictures last. */
  priority?: RequestPriority
  /** Called as the request goes out, which can be a while after it was made. */
  begun?: () => void
  /** One VRX makes on its own again and again, so a failure counts for the pause. */
  isAutomatic?: boolean
}

/** Which program asks, and where to reach who makes it: VRChat turns away those that do not say. */
export const USER_AGENT = `VRX/${__APP_VERSION__} (https://github.com/Imperix1155/VRX)`

const FAILURES_BEFORE_PAUSE = 3
const PAUSE_MS = 60_000

export function failed(error: string): LoginResult {
  return { ok: false, needs2fa: false, error }
}

/** Lets the connection go without reading the rest of an answer. */
export async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {})
}

async function jsonOf(response: Response): Promise<unknown> {
  const { ok, status } = response
  if (!ok) {
    await discard(response)
    throw status === 401 || status === 403 ? new AuthError(status) : new HttpStatusError(status)
  }
  try {
    return await response.json()
  } catch (error) {
    // A write may be answered with nothing at all; whoever reads finds no record in it.
    if (error instanceof SyntaxError) return undefined
    throw new NetworkError('The reply broke off', error)
  }
}

export abstract class AccountAdapter<
  Key,
  Live extends Pick<ReconnectingPipeline<unknown>, 'start' | 'stop' | 'reconnectNow'>
> implements IPlatformAdapter {
  protected key: Key | null
  /** The code the platform wants before `key` is worth anything. */
  protected needsCode: TwoFactorMethod | null = null
  protected accountId: string | null = null
  protected displayName: string | null = null
  protected live: Live | null = null
  /** The platform accepted `key` in this run, and it is saved. */
  private isOpen = false
  private session = new AbortController()
  private signingIn = new AbortController()
  private checking: Promise<AuthStatus | null> | null = null
  /** The platform turned `key` down, and nobody signed in or out since. */
  private endedByPlatform = false
  private readonly subscribers = new Set<(event: AdapterEvent) => void>()
  /** Requests that failed since the last one that did not, and when the last of them did. */
  private failures = 0
  private failedAt = 0

  protected constructor(
    readonly platform: Platform,
    private readonly store: CredentialStore,
    protected readonly admission: ApiAdmissionController,
    protected readonly wiring: AccountWiring
  ) {
    this.key = this.savedKey()
  }

  // ── What each platform does its own way ─────────────────────────────────────

  /** Whether this is a whole key, fit to be sent in a header. */
  protected abstract isKey(value: unknown): value is Key
  protected abstract toText(key: Key): string
  protected abstract fromText(text: string): unknown
  /** Asks whose a sign-in is (`askSignIn`). Throws when the answer does not say. */
  protected abstract ask(signIn: SignIn<Key>, signal: AbortSignal): Promise<SignInAnswer<Key>>
  protected abstract headers(key: Key): Record<string, string>
  /** The live connection for the session `signal` belongs to, not yet started. */
  protected abstract liveConnection(signal: AbortSignal): Live
  abstract verify2fa(code: string): Promise<LoginResult>
  abstract getFriends(begun?: () => void): Promise<FriendRoster>
  abstract buildJoinUrl(instance: InstanceInfo, mode: JoinMode): string | null
  abstract selfInvite(location: string): Promise<void>

  // ── Signing in and out ──────────────────────────────────────────────────────

  login({ username, password }: Credentials): Promise<LoginResult> {
    // Reads as a wrong password, so that VRX never says what is odd about one.
    const isUsable =
      username.trim() !== '' &&
      password !== '' &&
      ![username, password].some(hasUnsafeCredentialCharacters)
    if (!isUsable) return Promise.resolve(failed('invalid_credentials'))
    return this.signIn({ username, password }, 'invalid_credentials')
  }

  /** "Use my sign-in from this PC": a key another program on this computer has. */
  importSession(key: Key): Promise<LoginResult> {
    if (!this.isKey(key)) return Promise.resolve(failed(SESSION_IMPORT_NOT_FOUND))
    return this.signIn({ key }, SESSION_IMPORT_REJECTED)
  }

  async getAuthStatus(): Promise<AuthStatus> {
    // A key from an earlier run counts once the platform accepted it. Another
    // sign-in may replace it meanwhile, and then that one counts.
    while (this.key !== null && this.needsCode === null && !this.isOpen) {
      this.checking ??= this.check(this.key).finally(() => {
        this.checking = null
      })
      const unclear = await this.checking
      if (unclear) return unclear
    }
    if (this.needsCode === null)
      return this.status(this.isOpen ? 'authenticated' : 'unauthenticated')
    return { ...this.status('needs-2fa'), twoFactorMethod: this.needsCode }
  }

  clearSession(): void {
    // First, because it may throw: a restart must not bring back an account
    // that was reported as signed out.
    this.store.delete()
    this.signingIn.abort()
    this.key = null
    this.endedByPlatform = false
    this.endAccount()
    this.emit({ type: 'auth-invalidated', platform: this.platform })
  }

  captureLease(): AbortSignal | null {
    return this.isOpen ? this.session.signal : null
  }

  /** The open session's lease, for what the adapter asks for itself. */
  protected lease(): AbortSignal {
    if (!this.isOpen) throw new AuthError()
    return this.session.signal
  }

  /** The signed-in user's own id, for a request about them. */
  protected get me(): string {
    if (this.accountId === null) throw new AuthError()
    return this.accountId
  }

  /**
   * An id on its way into a request. It can hold nothing but letters, digits,
   * `_` and `-`, so it means itself wherever it is put; anything else is never
   * sent.
   */
  protected checked(isId: (platform: Platform, id: string) => boolean, id: string): string {
    if (!isId(this.platform, id)) throw new PlatformDataError(`Not an id of ${this.platform}`)
    return id
  }

  /** One sign-in at a time: the one started last wins. */
  protected startSignIn(): AbortSignal {
    this.signingIn.abort()
    this.signingIn = new AbortController()
    return this.signingIn.signal
  }

  /**
   * A sign-in the user asked for. Nothing changes before the platform accepts
   * it, so whoever is signed in stays so when it fails. `refused` is what to
   * answer when the platform turns it down.
   */
  protected async signIn(
    signIn: SignIn<Key>,
    refused: string,
    signal = this.startSignIn()
  ): Promise<LoginResult> {
    let answer: SignInAnswer<Key>
    try {
      answer = await this.ask(signIn, signal)
      throwIfCancelled(signal)
    } catch (error) {
      const code = signInFailure(error)
      if (!signal.aborted) this.log('warn', 'a sign-in got no usable answer', { code })
      return failed(code)
    }
    if (answer.is === 'refused') return failed(refused)
    if (answer.is === 'half') {
      if (!this.holds(answer.key)) {
        // Without the code nobody is signed in, and a restart must not bring
        // back whoever was.
        try {
          this.store.delete()
        } catch {
          return failed(CREDENTIAL_PERSISTENCE_FAILED)
        }
      }
      this.hold(answer.key, answer.needsCode)
      return { ok: false, needs2fa: true, method: answer.needsCode }
    }
    this.failures = 0
    if (this.open(answer)) return { ok: true }
    return {
      ok: false,
      needs2fa: false,
      error: CREDENTIAL_PERSISTENCE_FAILED,
      sessionCleared: true
    }
  }

  /** Shows the platform a key it has not seen in this run. Null once that is settled. */
  private async check(key: Key): Promise<AuthStatus | null> {
    const { signal } = this.session
    try {
      const answer = await this.ask({ key }, signal)
      throwIfCancelled(signal)
      if (answer.is === 'accepted') this.open(answer)
      else if (answer.is === 'half') this.hold(key, answer.needsCode)
      else this.drop()
      return null
    } catch (error) {
      // Another sign-in or a sign-out settled it.
      if (signal.aborted) return null
      const code = signInFailure(error)
      const isPassing = code === 'network_error' || code === 'rate_limited'
      return { ...this.status('error'), ...(isPassing ? { unreachable: true as const } : {}) }
    }
  }

  /**
   * The platform accepted a sign-in and said whose it is. The key is saved
   * before anything may use it: false, and nobody signed in, when that fails.
   */
  protected open({ key, accountId, displayName, onOpen }: Accepted<Key>): boolean {
    if (!this.holds(key)) {
      // A new key for whoever is signed in only ends what was under way.
      if (accountId === this.accountId) this.endSession()
      else this.endAccount()
    }
    this.key = key
    this.needsCode = null
    this.endedByPlatform = false
    this.accountId = accountId
    this.displayName = displayName
    try {
      this.store.save(this.toText(key))
    } catch {
      this.log('warn', 'the sign-in could not be saved')
      this.forget()
      return false
    }
    this.isOpen = true
    this.wiring.onIdentity(accountId)
    onOpen?.()
    this.connect()
    return true
  }

  /** Keeps a key the platform still wants something for, with nobody signed in. */
  protected hold(key: Key, needsCode: TwoFactorMethod | null): void {
    this.endAccount()
    this.key = key
    this.needsCode = needsCode
    this.endedByPlatform = false
  }

  /** The platform turned the key down: it is no use any more, here or on disk. */
  protected drop(): void {
    this.forget()
    this.endedByPlatform = true
  }

  /**
   * The platform answered 401 to a request of this session. That may be the
   * second factor running out, so the key stays: whoever hears of this asks for
   * the status, which finds out.
   */
  protected sessionRefused(): void {
    this.endSession()
    this.emit({ type: 'auth-invalidated', platform: this.platform })
  }

  /** Stops what the session was doing; each platform forgets what it read. */
  protected endSession(): void {
    this.isOpen = false
    this.session.abort()
    this.session = new AbortController()
    if (this.live === null) return
    this.live.stop()
    this.live = null
    // A stopped connection says nothing more, and its last "live" would stand.
    this.emit({ type: 'connection', platform: this.platform, health: 'down' })
  }

  private endAccount(): void {
    this.accountId = null
    this.displayName = null
    this.needsCode = null
    this.endSession()
    this.wiring.onIdentity(null)
  }

  private forget(): void {
    this.key = null
    this.endAccount()
    try {
      this.store.delete()
    } catch {
      /* the platform gets to see it once more after a restart */
    }
  }

  protected holds(key: Key): boolean {
    return this.key !== null && this.toText(this.key) === this.toText(key)
  }

  private savedKey(): Key | null {
    try {
      const text = this.store.load()
      const key = text === undefined ? null : this.fromText(text)
      if (this.isKey(key)) return key
    } catch {
      this.log('warn', 'the saved sign-in could not be read')
    }
    return null
  }

  private status(state: AuthState): AuthStatus {
    const isSignedIn = state === 'authenticated'
    return {
      platform: this.platform,
      state,
      accountId: isSignedIn ? this.accountId : null,
      displayName: isSignedIn ? this.displayName : null,
      ...(state === 'unauthenticated' && this.endedByPlatform
        ? { endedByPlatform: true as const }
        : {})
    }
  }

  // ── Requests ────────────────────────────────────────────────────────────────

  /**
   * One request with the account's key, and the JSON it is answered with:
   * whoever asks reads that with a parser. A 401 ends the session.
   */
  protected async request(url: string, options: RequestOptions): Promise<unknown> {
    const { signal, method, body, priority = 'interactive', begun, isAutomatic } = options
    const init = (): RequestInit => {
      // Others may have failed while this one waited for its turn.
      this.throwIfPaused()
      begun?.()
      const headers = this.headers(this.key!)
      if (body === undefined || body instanceof FormData) return { method, headers, body }
      return {
        method,
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }
    }
    try {
      this.throwIfPaused()
      const reply = await jsonOf(await this.send(url, init, signal, priority))
      throwIfCancelled(signal)
      this.failures = 0
      return reply
    } catch (error) {
      throwIfCancelled(signal)
      if (error instanceof AuthError && error.status !== undefined) this.onRefused(error.status)
      else if (error instanceof NetworkError && isAutomatic) this.countFailure()
      throw error
    }
  }

  /** A 401 counts for the pause: a session that is refused again and again must come to rest. */
  protected onRefused(status: 401 | 403): void {
    if (status !== 401) return
    this.countFailure()
    this.sessionRefused()
  }

  /** The answer to one request of a sign-in, when it is one; a refusal is null. */
  protected async askSignIn(
    url: string,
    init: () => RequestInit,
    signal: AbortSignal,
    refusals: readonly number[],
    priority: RequestPriority = 'interactive'
  ): Promise<{ body: unknown; cookies: string } | null> {
    const response = await this.send(url, init, signal, priority)
    if (refusals.includes(response.status)) {
      await discard(response)
      return null
    }
    const cookies = response.headers.getSetCookie().join('; ')
    return { body: await jsonOf(response), cookies }
  }

  /** Sends one request when its turn comes. `init` is asked only then. */
  protected async send(
    url: string,
    init: () => RequestInit,
    signal: AbortSignal,
    priority: RequestPriority
  ): Promise<Response> {
    await this.admission.acquire({ signal, priority, rejectOnCooldown: true })
    // An answer that came between the turn and this line may have changed both.
    throwIfCancelled(signal)
    this.admission.throwIfCoolingDown()
    const request = init()
    let response: Response
    try {
      response = await fetch(url, {
        ...request,
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(API_TIMEOUT_MS)])
      })
    } catch (error) {
      throwIfCancelled(signal)
      throw new NetworkError('Request failed', error)
    }
    if (response.status === 429) {
      this.admission.rateLimited(response.headers.get('Retry-After'))
      await discard(response)
      throw new RateLimitError('The platform asked VRX to slow down')
    }
    if (response.ok) this.admission.succeeded()
    return response
  }

  private throwIfPaused(): void {
    const isPaused =
      this.failures >= FAILURES_BEFORE_PAUSE && performance.now() - this.failedAt < PAUSE_MS
    if (isPaused) throw new RequestsPausedError()
  }

  private countFailure(): void {
    this.failures += 1
    this.failedAt = performance.now()
    if (this.failures !== FAILURES_BEFORE_PAUSE) return
    this.log('warn', 'three requests in a row failed; pausing requests for a minute')
  }

  // ── The live connection ─────────────────────────────────────────────────────

  /** It runs while somebody listens and a session is open. */
  subscribe(handler: (event: AdapterEvent) => void): Unsubscribe {
    this.subscribers.add(handler)
    if (this.live === null) this.connect()
    return () => {
      if (!this.subscribers.delete(handler) || this.subscribers.size > 0) return
      this.live?.stop()
      this.live = null
    }
  }

  /** Main calls this after the computer slept: a dead connection can look open. */
  reconnectNow(): void {
    this.live?.reconnectNow()
  }

  private connect(): void {
    this.live?.stop()
    this.live = null
    if (!this.isOpen || this.subscribers.size === 0) return
    this.live = this.liveConnection(this.session.signal)
    this.live.start()
  }

  /** What either live connection needs; both share the line's "slow down". */
  protected liveDeps(): PipelineDeps {
    return {
      onEvent: (event) => this.emit(event),
      log: (level, message, meta) => this.log(level, message, meta),
      onUpgradeRateLimited: (retryAfter) => this.admission.rateLimited(retryAfter),
      cooldownRemainingMs: () => this.admission.cooldownRemainingMs
    }
  }

  protected emit(event: AdapterEvent): void {
    for (const subscriber of this.subscribers) {
      try {
        subscriber(event)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.log('warn', 'an event was not taken in everywhere', { message })
      }
    }
  }

  protected log(level: 'info' | 'warn' | 'debug', message: string, meta?: unknown): void {
    this.wiring.log(level, `${this.platform}: ${message}`, meta)
  }
}
