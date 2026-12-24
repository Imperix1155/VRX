import { RosterRefresh, type RosterReadHooks } from './RosterRefresh'
import { UserReadShare } from './UserReadShare'
import { ApiAdmissionController } from './ApiAdmissionController'
import type {
  AdapterEvent,
  AuthStatus,
  Credentials,
  Friend,
  InstanceInfo,
  JoinMode,
  LoginResult
} from '@shared/types'
import {
  CREDENTIAL_PERSISTENCE_FAILED,
  SESSION_IMPORT_NOT_FOUND,
  SESSION_IMPORT_REJECTED
} from '@shared/types'
import { z } from 'zod'
import type { FriendRoster, IPlatformAdapter, Unsubscribe } from './IPlatformAdapter'
import type { PipelineSocket } from './ReconnectingPipeline'
import type { RequestLease } from './RequestLease'
import { CvrApiClient, cvrAuthEnvelopeSchema, type CVRCredentials } from './CvrApiClient'
import { CvrPipeline } from './cvr/CvrPipeline'
import { fetchCvrFriends } from './cvr/fetchCvrFriends'
import { parseCvrPrivacy } from './cvr/parseCvrPrivacy'
import { createCvrInstanceResolver, type ResolvedCvrInstance } from './cvr/resolveCvrInstance'
import {
  AuthSessionPendingError,
  CVRAuthError,
  CVRNetworkError,
  CVRRateLimitError,
  isNotFoundStatus,
  NetworkError,
  signInFailure
} from './errors'
import {
  FriendActionRefusedError,
  FriendActionUnavailableError,
  type FriendActionsAdapter,
  type FriendRequestRecord
} from './FriendActionsAdapter'
import type { FriendRequestAnswer } from '@shared/friendActions'
import { buildCvrJoinUrl } from './cvr/buildCvrJoinUrl'
import type { OwnProfile, OwnProfileChanges } from '@shared/ownProfile'
import { OwnProfileDataError, type OwnProfileAdapter } from './OwnProfileAdapter'
import { parseCvrOwnProfile } from './cvr/parseOwnProfile'
import { extractCvrPlatformUserId } from './cvr/cvrPlatformUserId'
import { hasUnsafeCredentialCharacters, isValidCvrSession } from './credentialValidation'
import type {
  ExploreAdapter,
  ExploreRequestContext,
  ExploreRoomEvidence,
  ExploreWorldDetail,
  ExploreWorldEvidence
} from './ExploreAdapter'
import { ExploreDataError } from './ExploreAdapter'
import {
  parseCvrExploreCandidates,
  parseCvrExplorePublicAccess,
  parseCvrExploreRoom,
  parseCvrExploreWorld
} from './cvr/parseExplore'
import type { AdapterRequestOptions } from './BaseAdapter'
import { assertRequestLease } from './RequestLease'
import {
  SocialDataError,
  SocialNotSentError,
  type SocialActionAdapter
} from './SocialActionAdapter'
import { AVATAR_LIBRARY_MAX_ITEMS, isAvatarId, type AvatarItem } from '@shared/avatarLibrary'
import {
  AvatarDataError,
  type AvatarLibraryAdapter,
  type OwnAvatarsPage
} from './AvatarLibraryAdapter'
import {
  parseCvrAvatarDetails,
  parseCvrCurrentAvatar,
  parseCvrOwnAvatars
} from './cvr/parseAvatars'
import {
  COMMUNITY_LIST_MAX_WORLDS,
  COMMUNITY_MY_GROUPS_MAX,
  COMMUNITY_PROFILE_MAX_ITEMS,
  COMMUNITY_SEARCH_MAX_RESULTS,
  isCommunityUserId,
  type CommunityGroup,
  type CommunityWorld,
  type PersonProfile,
  type WorldList
} from '@shared/community'
import { isHomeWorldId } from '@shared/homeWorld'
import {
  CommunityDataError,
  type CommunityAdapter,
  type CommunityList,
  type CommunitySearchPage
} from './CommunityAdapter'
import { parseAccountNoteReply, type AccountNoteAdapter } from './AccountNoteAdapter'
import { HomeWorldIdError, type HomeWorldAdapter } from './HomeWorldAdapter'
import {
  GameFavoritesDataError,
  isCvrUserCategory,
  isGameFavoriteId,
  parseCvrCategories,
  parseCvrItemCategories,
  type GameFavoriteChange,
  type GameFavoriteMembership,
  type GameFavoritesAdapter,
  type GameFavoritesRead
} from './GameFavoritesAdapter'
import { GAME_FAVORITE_WORLDS_MAX } from '@shared/gameFavorites'
import type { RequestPriority } from './ApiAdmissionController'
import {
  parseCvrGroups,
  parseCvrPlayersOnline,
  parseCvrProfile,
  parseCvrProfileWorlds,
  parseCvrSearch
} from './cvr/parseCommunity'

/** The presence-snapshot member of AdapterEvent (no exported alias in shared). */
type PresenceSnapshotEvent = Extract<AdapterEvent, { type: 'presence-snapshot' }>

const cvrCurrentUserSchema = cvrAuthEnvelopeSchema.extend({
  data: cvrAuthEnvelopeSchema.shape.data.extend({
    userId: z.string().refine((userId) => {
      const parsed = extractCvrPlatformUserId(userId)
      return parsed.ok && parsed.platformUserId === userId.toLowerCase()
    })
  })
})

const CVR_EXPLORE_CANDIDATE_LIMIT = 12
/** Most pages VRX reads from one of the user's world categories. */
const CVR_FAVORITE_PAGES_MAX = 8
const EXPLORE_ROOM_ID_LIMIT = 100
const cvrExploreWorldId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const cvrExploreRoomId = /^i\+[0-9a-f]{16}-[0-9a-f]{6}-[0-9a-f]{6}-[0-9a-f]{8}$/i

/**
 * A sign-in or imported-session request: interactive, and never sent again on
 * its own. A request ChilloutVR asks to slow down ends that try, since
 * resending would only stretch the limit (docs/api-policy.md).
 */
function signInRequestOptions(lease: RequestLease): AdapterRequestOptions {
  return { priority: 'interactive', lease, retry: 'none' }
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** Distinguish known non-public room evidence from unknown or conflicting access. */
function isKnownCvrNonPublicRoom(raw: Record<string, unknown>): boolean {
  const values = [
    ...(Object.hasOwn(raw, 'instanceSettingPrivacy') ? [raw.instanceSettingPrivacy] : []),
    ...(Object.hasOwn(raw, 'privacy') ? [raw.privacy] : [])
  ]
  if (values.length === 0) return false
  if (
    !values.every((value) => {
      if (parseCvrExplorePublicAccess(value) !== null) return true
      if (typeof value !== 'string') return false
      const access = parseCvrPrivacy(value)
      // Public-openness aliases that fail Explore's strict grammar are
      // incomplete evidence, never a verified private room.
      return access.opennessUnknown !== true && access.openness !== 'public'
    })
  ) {
    return false
  }
  // A public marker that failed the stricter discovery parser means conflicting
  // fields, never a verified private room.
  return values.every((value) => parseCvrExplorePublicAccess(value) === null)
}

/** Live-pipeline wiring (VRX-58), injected at the call site so this file stays
 *  electron-free: the real socketFactory (ws + upgrade headers) and the
 *  electron-log bridge live in main/app.ts; tests inject fakes. */
export interface CvrLiveWiring {
  /** Captures main's location fence when a physical roster read begins. */
  captureRosterRevision?: () => number
  socketFactory?: (url: string, headers: Record<string, string>) => PipelineSocket
  log?: (level: 'info' | 'warn' | 'debug', message: string, meta?: unknown) => void
  /**
   * Main-process hook for clearing account-scoped consumers such as FriendAlerts.
   * `identityRetained` marks a mid-session access-key rotation for the same
   * account: requests are still fenced, but nothing account-scoped changed.
   */
  onSessionBoundary?: (boundary: { identityRetained: boolean }) => void
  /** Publishes the current platform identity after adapter state settles. */
  onIdentity?: (accountId: string | null) => void
}

/**
 * Persistence for the CVR session (username + accessKey), safeStorage-backed in
 * production. INJECTED so `CvrAdapter` stays electron-free and unit-testable —
 * the real store is wired at the call site (mirrors `VrcCredentialStore`, VRX-157).
 */
export interface CvrCredentialStore {
  load(): CVRCredentials | undefined
  save(credentials: CVRCredentials, accountId: string | null): void
  /** Remove the persisted session so a dead accessKey can't survive a restart. */
  delete(): void
  /** Explicit sign-out: remove the session and remember the choice, so the next
   *  launch does not import an external session. Falls back to delete(). */
  signOut?(): void
}

/**
 * Concrete ChilloutVR adapter (VRX-37) — direct login + session persistence and
 * restore (VRX-174).
 *
 * BOTH auth legs use `authenticateRaw`: a wrong password is
 * a clean `invalid_credentials`, and an automatic session validation that fails
 * with a NON-2xx (401/5xx) or a schema-drifted body records NO breaker failure —
 * so it can't fast-fail a later correct-password login (the guarded-reauth-
 * poisons-login bug Codex caught, 2026-07-06; the guarded path only protects the
 * DATA methods). Network throws from automatic validation are likewise exempt;
 * interactive login retains its normal circuit behavior after resetting it.
 * A dead key (401) clears the session; other trouble reports `error` WITHOUT
 * clearing, so a flaky boot never logs the user out.
 *
 * `getFriends` returns the static roster (VRX-57) and `subscribe` drives live
 * presence over the shared `CvrPipeline` (VRX-58). Restored credentials remain
 * unavailable to authenticated REST and that pipeline until one-shot ACCESS_KEY
 * validation and durable owner binding succeed; validation restarts the waiting
 * loop without another auth request. Instances = VRX-59/60. CVR has NO 2FA leg
 * — `verify2fa` rejects per the interface.
 */
export class CvrAdapter
  extends CvrApiClient
  implements
    IPlatformAdapter,
    ExploreAdapter,
    AvatarLibraryAdapter,
    CommunityAdapter,
    OwnProfileAdapter,
    SocialActionAdapter,
    AccountNoteAdapter,
    HomeWorldAdapter,
    GameFavoritesAdapter,
    FriendActionsAdapter
{
  private readonly rosterRefresh = new RosterRefresh(
    (hooks) => this.readFriends(hooks),
    () => this.admission.cooldownRemainingMs,
    () => this.live?.captureRosterRevision?.(),
    () => this.admission.rateLimitRevision
  )
  /** One person's `/users/{id}` answer for the profile, note and block checks. */
  private readonly userReads = new UserReadShare()
  private sessionAbort = new AbortController()
  private loginAbort = new AbortController()
  private session: CVRCredentials | null = null
  private displayName: string | null = null
  private accountId: string | null = null
  private validationInFlight: Promise<AuthStatus> | null = null
  /** One in-flight reauth after a data-path 403 (see handleDataAuthFailure). */
  private forbiddenCheckInFlight: Promise<void> | null = null
  /** Session generation that already spent its one confirming reauth. */
  private forbiddenConfirmedGeneration: number | null = null
  /** The session whose refused live socket already asked /users/auth. A
   *  reconnecting socket asks at most once per session, whatever the answer. */
  private socketRefusalCheckedGeneration: number | null = null
  /** Fences async account-scoped cache writes across session replacement. */
  private sessionGeneration = 0
  /** Last-started-wins fence for direct-login responses and body parsing. */
  private loginOperationGeneration = 0
  // True once the current session has been proven this launch — by a fresh
  // login (AuthType 2 just succeeded) or ONE successful restore validation.
  // Gates the reauth in getAuthStatus so we never re-login on every status
  // check: CVR's /users/auth rotates/rate-limits, and re-authing on each
  // navigation churned the session and logged the user out (VRX-190). After
  // this, the session is trusted in-memory; a dead key surfaces on the data
  // path (getFriends 401 → automatic session invalidation).
  private validated = false
  /** ChilloutVR refused the session VRX held; cleared by a new session or a sign-out. */
  private sessionEndedByPlatform = false

  // ── Live pipeline state (VRX-58) — one shared socket per account ──
  private pipeline: CvrPipeline | null = null
  private readonly subscribers = new Set<(event: AdapterEvent) => void>()
  // Snapshot entries intentionally carry ids only. Keep the latest successful
  // REST roster's names in main so native notifications can resolve readable
  // copy without fabricating profile fields on AdapterEvent.
  private readonly friendNames = new Map<string, string>()
  /** Friend id → categories, from the last roster read and VRX's own writes. */
  private readonly friendCategories = new Map<string, string[]>()
  /** Monotonic order fence: only the newest same-generation roster may write names. */
  private friendNamesRequestSequence = 0
  private friendNamesCommittedSequence = 0

  // ── Instance enrichment (VRX-59) ──
  // The WS wire has no world id/thumbnail and only the creator-set instance
  // label; the resolver fills those from GET /instances/{id} (TTL-cached).
  // `this.get` carries auth + the BaseAdapter rate limiter + typed errors.
  // A private or closed instance answers with an error status as a normal,
  // cached "unavailable" result, so lookups never feed the shared circuit
  // breaker (three of them would otherwise block the roster for a minute).
  private readonly instanceResolver = createCvrInstanceResolver({
    fetcher: (path, schema, options) =>
      this.get(path, schema, {
        ...options,
        recordCircuitFailure: false,
        retry: options?.priority === 'interactive' ? 'bounded' : 'none'
      })
  })
  /** Last successful enrichment for instance ids in the current full snapshot.
   *  Survives resolver TTL expiry so a refresh never makes metadata blink. */
  private readonly lastResolvedInstances = new Map<string, ResolvedCvrInstance>()
  /** Last snapshot from the pipeline — re-enriched + re-emitted as resolutions land. */
  private lastSnapshot: PresenceSnapshotEvent | null = null
  /** Ids with a re-emit callback already attached — in-flight ids still `peek()`
   *  as undefined, so without this every rapid delta snapshot would stack another
   *  callback on the same promise → N×M duplicate re-emits (Sol review, High). */
  private readonly pendingResolutions = new Set<string>()
  /**
   * Default-priority presence refreshes may overlap an interactive detail
   * lookup for the same id. The resolver deliberately permits that bypass, so
   * the adapter keeps a request-order fence for the last-known UI enrichment:
   * an older background completion must not replace a newer interactive value.
   */
  private instanceResolutionRequestSequence = 0
  private readonly latestBackgroundResolutionSequence = new Map<string, number>()
  private readonly latestInteractiveResolutionSequence = new Map<string, number>()
  /** One best-effort REST name warm per session; failures remain retryable. */
  private rosterWarmStarted = false

  constructor(
    private readonly store: CvrCredentialStore,
    admission?: ApiAdmissionController,
    private readonly live?: CvrLiveWiring
  ) {
    super(admission)
    // Session restore (VRX-174) — adopt any persisted session; tolerate a
    // missing/locked store. Validation is lazy: the first getAuthStatus()
    // reauthenticates server-side before 'authenticated' is ever reported.
    try {
      const stored = this.store.load()
      if (stored && isValidCvrSession(stored.username, stored.accessKey)) this.adoptSession(stored)
    } catch {
      /* no usable persisted session */
    }
  }

  async login(creds: Credentials): Promise<LoginResult> {
    const operationGeneration = ++this.loginOperationGeneration
    this.loginAbort.abort()
    this.loginAbort = new AbortController()
    const lease: RequestLease = {
      generation: operationGeneration,
      signal: this.loginAbort.signal,
      isCurrent: () => this.isLoginOperationCurrent(operationGeneration)
    }
    // ── CVR-2FA SEAM (owner directive 2026-07-28, VRX-229 review) ──────────
    // ChilloutVR has NO second factor as of 2026-07 (verified: the auth
    // response carries no 2FA field; docs/api-volatility.md row). If CVR ever
    // adds one, wire it HERE, mirroring VrcAdapter's shape end-to-end:
    //   1. login() returns { ok: false, needs2fa: true, method } instead of
    //      rejecting, and remembers the pending method like
    //      VrcAdapter.pendingTwoFactorMethod;
    //   2. implement verify2fa() against CVR's verify endpoint (today it
    //      rejects per the IPlatformAdapter contract);
    //   3. getAuthStatus() maps CVR's "second factor expired" signal to
    //      'needs-2fa' + twoFactorMethod (the VRX-173 reprompt path);
    //   4. renderer: the method-aware code prompt exists and is reusable, but
    //      BOTH surfaces hardcode platform:'vrchat' today — LoginScreen.tsx
    //      (login + verify2fa calls) and AccountCard.tsx (the needs-2fa branch
    //      and its verify2fa call). Each must thread the real platform or a
    //      CVR code gets no prompt / is submitted to VrcAdapter (dual-lineage
    //      review catch, VRX-229).
    // VRX-229's lesson applies: pin the VERIFY ENDPOINT against CVR's actual
    // API contract (probe it live), never against our own implementation.
    if (creds.twoFactorCode) return { ok: false, needs2fa: false, error: 'unsupported_2fa' }

    const email = creds.username
    const password = creds.password
    if (
      !email.trim() ||
      !password ||
      hasUnsafeCredentialCharacters(email) ||
      hasUnsafeCredentialCharacters(password)
    ) {
      // Indistinguishable from a wrong password on purpose — no oracle for
      // which characters the validator rejects (safe generic error, VRX-37 AC).
      return { ok: false, needs2fa: false, error: 'invalid_credentials' }
    }

    // A deliberate login must always reach the wire — background/data-call
    // failures (e.g. a stale restored session on boot) can open the shared
    // circuit breaker and otherwise fast-fail this as "cannot connect" for the
    // 60s reset window even with correct credentials (VRX-190 follow-up).
    this.resetCircuit()

    let response: Response
    try {
      response = await this.authenticateRaw(2, email, password, signInRequestOptions(lease))
    } catch (error) {
      return this.unansweredSignIn(operationGeneration, error, 'cvr login: request failed')
    }
    if (!this.isLoginOperationCurrent(operationGeneration)) return this.supersededLoginResult()

    if (response.status === 401 || response.status === 403) {
      return { ok: false, needs2fa: false, error: 'invalid_credentials' }
    }
    if (!response.ok) return { ok: false, needs2fa: false, error: `http_${response.status}` }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      if (!this.isLoginOperationCurrent(operationGeneration)) return this.supersededLoginResult()
      return { ok: false, needs2fa: false, error: 'bad_response' }
    }
    if (!this.isLoginOperationCurrent(operationGeneration)) return this.supersededLoginResult()
    const parsed = cvrCurrentUserSchema.safeParse(body)
    if (!parsed.success) return { ok: false, needs2fa: false, error: 'unexpected_response' }
    if (!isValidCvrSession(parsed.data.data.username, parsed.data.data.accessKey)) {
      return { ok: false, needs2fa: false, error: 'invalid_credentials' }
    }

    // The accessKey — not the password — is the session from here on. The
    // password is never stored, logged, or persisted (VRX-37 AC).
    if (!this.isLoginOperationCurrent(operationGeneration)) return this.supersededLoginResult()
    this.adoptSession(
      {
        username: parsed.data.data.username,
        accessKey: parsed.data.data.accessKey
      },
      false
    )
    this.accountId = parsed.data.data.userId
    if (!this.isLoginOperationCurrent(operationGeneration)) return this.supersededLoginResult()
    if (!this.persist()) return this.persistenceFailure()
    // A fresh login is consumer-ready only after its owner-bound credential is
    // durable; subsequent status checks may then trust it without re-authing.
    this.validated = true
    this.live?.onIdentity?.(this.accountId)
    this.restartPipeline()
    return { ok: true }
  }

  verify2fa(): Promise<LoginResult> {
    // Platforms without a 2-leg 2FA flow reject this (IPlatformAdapter contract).
    return Promise.resolve({ ok: false, needs2fa: false, error: 'unsupported_2fa' })
  }

  /**
   * "Use my sign-in from this PC": an access key read from the game's
   * auto-login profile or CVRX. It is a login like any other, so it supersedes
   * older login work, but it authenticates by ACCESS_KEY (AuthType 1). Nothing
   * is installed or persisted until CVR accepts the key and names its owner; a
   * rejected or unreadable reply leaves the current session untouched.
   */
  async importSession(imported: CVRCredentials): Promise<LoginResult> {
    const operationGeneration = ++this.loginOperationGeneration
    this.loginAbort.abort()
    this.loginAbort = new AbortController()
    const lease: RequestLease = {
      generation: operationGeneration,
      signal: this.loginAbort.signal,
      isCurrent: () => this.isLoginOperationCurrent(operationGeneration)
    }
    if (!isValidCvrSession(imported.username, imported.accessKey)) {
      return { ok: false, needs2fa: false, error: SESSION_IMPORT_NOT_FOUND }
    }
    // Deliberate, like login: a breaker opened by background trouble must not
    // fast-fail this press.
    this.resetCircuit()

    let response: Response
    try {
      response = await this.authenticateRaw(
        1,
        imported.username,
        imported.accessKey,
        signInRequestOptions(lease)
      )
    } catch (error) {
      return this.unansweredSignIn(operationGeneration, error, 'cvr session import: request failed')
    }
    if (!this.isLoginOperationCurrent(operationGeneration)) return this.supersededLoginResult()

    if (response.status === 401 || response.status === 403) {
      return { ok: false, needs2fa: false, error: SESSION_IMPORT_REJECTED }
    }
    if (!response.ok) return { ok: false, needs2fa: false, error: `http_${response.status}` }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      if (!this.isLoginOperationCurrent(operationGeneration)) return this.supersededLoginResult()
      return { ok: false, needs2fa: false, error: 'bad_response' }
    }
    if (!this.isLoginOperationCurrent(operationGeneration)) return this.supersededLoginResult()
    const parsed = cvrCurrentUserSchema.safeParse(body)
    if (!parsed.success) return { ok: false, needs2fa: false, error: 'unexpected_response' }
    const { username, accessKey, userId } = parsed.data.data
    if (!isValidCvrSession(username, accessKey)) {
      return { ok: false, needs2fa: false, error: SESSION_IMPORT_REJECTED }
    }

    // CVR may rotate the key on reauth; the one it returned is the session.
    this.adoptSession({ username, accessKey }, false)
    this.accountId = userId
    if (!this.persist()) return this.persistenceFailure()
    this.validated = true
    this.live?.onIdentity?.(this.accountId)
    this.restartPipeline()
    return { ok: true }
  }

  async getAuthStatus(): Promise<AuthStatus> {
    if (!this.session) return this.status('unauthenticated')
    // Already proven this launch (fresh login or a prior restore validation) →
    // trust the in-memory session; NO network call. This is what makes the
    // session stick across navigation — re-authing here rotated/rate-limited
    // CVR's /users/auth and logged the user out on the second check (VRX-190).
    if (this.validated) return this.status('authenticated')
    // First check of a RESTORED session (VRX-174) — validate it once. Serialize
    // concurrent callers so two overlapping reauths can't clobber each other.
    this.validationInFlight ??= this.validateSession().finally(() => {
      this.validationInFlight = null
    })
    return this.validationInFlight
  }

  private async validateSession(): Promise<AuthStatus> {
    // Capture the session under validation. A concurrent login() can replace it
    // while we await; its result must NEVER clobber the newer session (verifier
    // 2026-07-06 — a stale reauth's 401 was wiping a just-logged-in session).
    const validated = this.session
    if (!validated) return this.status('unauthenticated')

    // Breaker-free reauth (AuthType 1 = ACCESS_KEY) — parse the raw Response
    // ourselves so validation failures never poison the login circuit (Codex,
    // 2026-07-06), exactly as VrcAdapter.getAuthStatus interprets rawRequest.
    let response: Response
    try {
      response = await this.authenticateRaw(1, validated.username, validated.accessKey, {
        priority: 'interactive',
        recordCircuitFailure: false,
        // As on VRChat: a paused platform must not hide a session that ended.
        ignoreOpenCircuit: true,
        lease: this.captureSessionLease()
      })
    } catch (error) {
      // Network trouble — the session may still be
      // fine; report error WITHOUT clearing (a flaky boot must not log out).
      // Only no answer at all may be re-checked while the window is hidden; a
      // 429 is a refusal.
      return (
        this.currentStatusIfSwapped(validated) ??
        (error instanceof NetworkError
          ? { ...this.status('error'), unreachable: true }
          : this.status('error'))
      )
    }

    // A newer session landed under us → this result is stale; don't mutate.
    const swapped = this.currentStatusIfSwapped(validated)
    if (swapped) return swapped

    if (response.status === 401 || response.status === 403) {
      // The key WE SENT was rejected — the session is dead. Clear it everywhere
      // so session restore can't re-adopt it next launch and 401 forever
      // (mirrors the VrcAdapter dead-cookie rule).
      this.invalidateSession(false)
      return this.status('unauthenticated')
    }
    if (!response.ok) return this.status('error') // 5xx etc — transient, don't clear

    let body: unknown
    try {
      body = await response.json()
    } catch {
      return this.currentStatusIfSwapped(validated) ?? this.status('error')
    }
    // Re-check after the body await too.
    const swappedAfterBody = this.currentStatusIfSwapped(validated)
    if (swappedAfterBody) return swappedAfterBody

    const parsed = cvrCurrentUserSchema.safeParse(body)
    // Schema drift is NOT a dead session — report error without clearing, and
    // (now) without recording a breaker failure that could block login.
    if (!parsed.success) return this.status('error')

    const { username, accessKey } = parsed.data.data
    if (!isValidCvrSession(username, accessKey)) {
      this.invalidateSession(false)
      return this.status('unauthenticated')
    }
    // CVR may ROTATE the accessKey on reauth — persist the rotation, or the next
    // restore would present the stale key and silently log the user out.
    const credentialsRotated = accessKey !== validated.accessKey || username !== validated.username
    if (credentialsRotated) {
      this.adoptSession({ username, accessKey }, false)
    }
    this.displayName = username
    this.accountId = parsed.data.data.userId
    // Every validated restore must durably bind the credential to its owner.
    // Otherwise this process would report authenticated even though the next
    // launch cannot safely establish which account owns the stored session.
    if (!this.persist()) {
      this.persistenceFailure()
      return this.status('unauthenticated')
    }
    // Restored sessions become consumer-ready only after validation and the
    // owner binding have both committed successfully.
    this.validated = true
    this.live?.onIdentity?.(this.accountId)
    this.restartPipeline()
    return this.status('authenticated')
  }

  /**
   * When a concurrent login() replaced the session we were validating, our
   * result is stale: return the CURRENT session's status (authenticated if
   * login adopted a new one, unauthenticated if it was cleared) and mutate
   * nothing. Returns null when the session is unchanged (proceed normally).
   */
  private currentStatusIfSwapped(validated: CVRCredentials): AuthStatus | null {
    if (this.session === validated) return null
    return this.status(this.session ? 'authenticated' : 'unauthenticated')
  }

  /** Authenticated consumers must not use a restored session before validation
   *  and durable owner binding have both completed. */
  private assertDurableSession(): void {
    if (!this.session) throw new CVRAuthError()
    if (!this.validated) throw new AuthSessionPendingError()
  }

  protected override sessionRequestLease(): RequestLease {
    this.assertDurableSession()
    return this.captureSessionLease()
  }

  captureExploreLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async getExploreCandidates(context: ExploreRequestContext): Promise<ExploreWorldEvidence[]> {
    const raw = await this.runExploreRequest(context, () =>
      this.getExploreDiscovery(
        { kind: 'active-worlds' },
        z.unknown(),
        this.exploreRequestOptions(context)
      )
    )
    const outer = recordValue(raw)
    if (!outer || !Array.isArray(outer.entries)) {
      throw new ExploreDataError('ChilloutVR active worlds response was malformed')
    }
    return parseCvrExploreCandidates({
      ...outer,
      entries: outer.entries.slice(0, CVR_EXPLORE_CANDIDATE_LIMIT)
    })
  }

  async getExploreWorld(
    worldId: string,
    context: ExploreRequestContext
  ): Promise<ExploreWorldDetail | null> {
    if (!cvrExploreWorldId.test(worldId)) throw new ExploreDataError('Invalid ChilloutVR world id')
    const raw = await this.runExploreRequest(context, () =>
      this.getExploreDiscovery(
        { kind: 'world', worldId },
        z.unknown(),
        this.exploreRequestOptions(context)
      )
    )
    const outer = recordValue(raw)
    if (!outer || !Array.isArray(outer.instances)) {
      throw new ExploreDataError('ChilloutVR world response was malformed')
    }
    const truncated = outer.instances.length > EXPLORE_ROOM_ID_LIMIT
    const detail = parseCvrExploreWorld(
      { ...outer, instances: outer.instances.slice(0, EXPLORE_ROOM_ID_LIMIT) },
      worldId
    )
    if (!detail) {
      throw new ExploreDataError('ChilloutVR world response did not match the requested world')
    }
    return truncated ? { ...detail, roomsComplete: false } : detail
  }

  async getExploreRoom(
    target: { worldId: string; instanceId: string },
    context: ExploreRequestContext
  ): Promise<ExploreRoomEvidence | null> {
    if (!cvrExploreWorldId.test(target.worldId) || !cvrExploreRoomId.test(target.instanceId)) {
      throw new ExploreDataError('Invalid ChilloutVR room target')
    }
    const raw = await this.runExploreRequest(context, () =>
      this.getExploreDiscovery(
        { kind: 'room', instanceId: target.instanceId },
        z.unknown(),
        this.exploreRequestOptions(context)
      )
    )
    const outer = recordValue(raw)
    const world = outer && Object.hasOwn(outer, 'world') ? recordValue(outer.world) : null
    if (!outer || outer.id !== target.instanceId || !world || world.id !== target.worldId) {
      throw new ExploreDataError('ChilloutVR room response did not match the requested target')
    }
    const room = parseCvrExploreRoom(raw, target.worldId, target.instanceId)
    if (room !== null) return room
    if (isKnownCvrNonPublicRoom(outer)) return null
    throw new ExploreDataError('ChilloutVR room access evidence was incomplete')
  }

  private exploreRequestOptions(context: ExploreRequestContext): AdapterRequestOptions {
    return {
      lease: context.lease,
      signal: context.signal,
      priority: context.priority,
      retry: 'none',
      // A closed room or removed world is an expected Explore answer. Three in
      // a row must not open the shared circuit and stall the friends list.
      recordCircuitFailure: false,
      beforeDispatch: context.beforeDispatch
    }
  }

  private async runExploreRequest<T>(
    context: ExploreRequestContext,
    request: () => Promise<T>
  ): Promise<T> {
    try {
      const value = await request()
      assertRequestLease(context.lease)
      return value
    } catch (error) {
      if (context.lease.isCurrent() && error instanceof CVRAuthError) {
        this.handleDataAuthFailure(error)
      }
      throw error
    }
  }

  // ── Avatar library (user-initiated reads and one switch at a time) ──────────

  captureAvatarLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async getOwnAvatars(lease: RequestLease): Promise<OwnAvatarsPage> {
    const accountId = this.accountId
    if (accountId === null) throw new CVRAuthError()
    const raw = await this.runCommunityRequest(lease, () =>
      this.get('/avatars', z.unknown(), this.communityOptions(lease))
    )
    const parsed = parseCvrOwnAvatars(raw, accountId, this.displayName)
    if (!parsed) throw new AvatarDataError('ChilloutVR avatar list response was malformed')
    const avatars = parsed.avatars.slice(0, AVATAR_LIBRARY_MAX_ITEMS)
    return {
      avatars,
      complete: parsed.skipped === 0 && avatars.length === parsed.avatars.length
    }
  }

  async getCurrentAvatar(lease: RequestLease): Promise<AvatarItem | null> {
    const accountId = this.accountId
    if (accountId === null) return null
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(`/users/${encodeURIComponent(accountId)}`, z.unknown(), this.communityOptions(lease))
    )
    const parsed = parseCvrCurrentAvatar(raw)
    // An unreadable reply is a failed load, never "wearing nothing".
    if (!parsed) throw new AvatarDataError('Malformed ChilloutVR current avatar')
    return parsed.avatar
  }

  async getAvatarDetails(avatarId: string, lease: RequestLease): Promise<AvatarItem | null> {
    if (!isAvatarId('chilloutvr', avatarId)) {
      throw new AvatarDataError('Invalid ChilloutVR avatar id')
    }
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(
        `/avatars/${encodeURIComponent(avatarId)}`,
        z.unknown(),
        this.communityOptions(lease)
      )
    )
    const avatar = parseCvrAvatarDetails(raw)
    return avatar?.avatarId === avatarId.toLowerCase() ? avatar : null
  }

  async switchAvatar(avatarId: string, lease: RequestLease): Promise<void> {
    if (!isAvatarId('chilloutvr', avatarId)) {
      throw new AvatarDataError('Invalid ChilloutVR avatar id')
    }
    // ChilloutVR switches with a GET (CVRX uses the same route).
    await this.runCommunityRequest(lease, () =>
      this.get(`/avatars/${encodeURIComponent(avatarId)}/switchAvatar`, z.unknown(), {
        ...this.communityOptions(lease),
        // A write is never sent twice on its own; the user can press again.
        retry: 'none'
      })
    )
  }

  // ── Friend actions (one press, one socket frame, never resent) ──────────────
  // ChilloutVR takes friend actions over `/users/ws`, as CVRX sends them:
  // `{ RequestType: 6 | 7 | 5, Data: { id } }`. The socket sends no reply, so a
  // sent frame is the success; the roster-changed push confirms an accept.

  captureFriendActionLease(): RequestLease {
    return this.sessionRequestLease()
  }

  /** A press is refused at once while the live socket is closed, never held. */
  canSendFriendAction(): boolean {
    return this.pipeline?.isConnected() ?? false
  }

  answerFriendRequest(
    record: FriendRequestRecord,
    answer: FriendRequestAnswer,
    lease: RequestLease
  ): Promise<void> {
    return this.sendFriendFrame(lease, record.senderId, (pipeline, id) =>
      answer === 'accept' ? pipeline.acceptFriendRequest(id) : pipeline.declineFriendRequest(id)
    )
  }

  sendFriendRequest(userId: string, lease: RequestLease): Promise<void> {
    return this.sendFriendFrame(lease, userId, (pipeline, id) => pipeline.sendFriendRequest(id))
  }

  private sendFriendFrame(
    lease: RequestLease,
    userId: string,
    send: (pipeline: CvrPipeline, id: string) => boolean
  ): Promise<void> {
    try {
      this.sendFriendFrameNow(lease, userId, send)
      return Promise.resolve()
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
  }

  private sendFriendFrameNow(
    lease: RequestLease,
    userId: string,
    send: (pipeline: CvrPipeline, id: string) => boolean
  ): void {
    if (!isCommunityUserId('chilloutvr', userId)) {
      throw new FriendActionRefusedError('Invalid ChilloutVR user id')
    }
    const id = userId.toLowerCase()
    if (id === this.accountId?.toLowerCase()) {
      throw new FriendActionRefusedError('A friend action cannot name the signed-in user')
    }
    assertRequestLease(lease)
    // A socket frame takes no admission slot, but it still honors a 429 cooldown.
    const cooldown = this.admission.cooldownRemainingMs
    if (cooldown > 0) throw new CVRRateLimitError(cooldown)
    // The pipeline is replaced at every session boundary, so a current lease
    // means this socket belongs to the same account.
    const pipeline = this.pipeline
    if (pipeline === null || !send(pipeline, id)) {
      throw new FriendActionUnavailableError('ChilloutVR live connection is not open')
    }
  }

  // ── Home world (one user-pressed write at a time) ───────────────────────────

  captureHomeWorldLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async setHomeWorld(worldId: string, lease: RequestLease): Promise<void> {
    if (!isHomeWorldId('chilloutvr', worldId)) {
      throw new HomeWorldIdError('Invalid ChilloutVR world id')
    }
    // ChilloutVR sets the home world with a GET (CVRX uses the same route).
    await this.runCommunityRequest(lease, () =>
      this.get(`/worlds/${encodeURIComponent(worldId)}/sethome`, z.unknown(), {
        ...this.communityOptions(lease),
        // A write is never sent twice on its own; the user can press again.
        retry: 'none'
      })
    )
  }

  // ── Community reads (profiles, search, lists, players online, groups) ───────
  // Read-only; each one follows a user action and waits in the shared line.

  captureCommunityLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async getProfile(userId: string, lease: RequestLease): Promise<PersonProfile | null> {
    const id = this.communityUserId(userId)
    let raw: unknown
    try {
      raw = await this.readSharedUser(id, lease)
    } catch (error) {
      // Only ChilloutVR saying "no such user" means the person is gone.
      if (isNotFoundStatus(error)) return null
      throw error
    }
    const profile = parseCvrProfile(raw)
    // A reply VRX can't read is a failed load, never a missing person.
    if (profile?.userId !== id) throw new CommunityDataError('Malformed ChilloutVR profile')
    return profile
  }

  async getProfileWorlds(
    userId: string,
    lease: RequestLease
  ): Promise<CommunityList<CommunityWorld>> {
    const id = this.communityUserId(userId)
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(`/users/${encodeURIComponent(id)}/worlds`, z.unknown(), this.communityOptions(lease))
    )
    const parsed = parseCvrProfileWorlds(raw)
    if (!parsed) throw new CommunityDataError('ChilloutVR world list response was malformed')
    return parsed
  }

  async getProfileGroups(
    userId: string,
    lease: RequestLease
  ): Promise<CommunityList<CommunityGroup>> {
    const id = this.communityUserId(userId)
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(`/users/${encodeURIComponent(id)}/groups`, z.unknown(), this.communityOptions(lease))
    )
    const parsed = parseCvrGroups(raw, false, COMMUNITY_PROFILE_MAX_ITEMS)
    if (!parsed) throw new CommunityDataError('ChilloutVR group list response was malformed')
    return parsed
  }

  async search(query: string, lease: RequestLease): Promise<CommunitySearchPage> {
    // The text is one path step, and "." or ".." can't be one: it finds
    // nothing, and nothing is sent.
    if (query === '.' || query === '..') return { people: [], worlds: [] }
    // One request answers people, worlds, avatars and props together.
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(`/search/${encodeURIComponent(query)}`, z.unknown(), this.communityOptions(lease))
    )
    const parsed = parseCvrSearch(raw, COMMUNITY_SEARCH_MAX_RESULTS)
    if (!parsed) throw new CommunityDataError('ChilloutVR search response was malformed')
    return parsed
  }

  async getWorldList(list: WorldList, lease: RequestLease): Promise<ExploreWorldEvidence[]> {
    const raw = await this.runCommunityRequest(lease, () =>
      this.getExploreDiscovery(
        { kind: 'world-list', list },
        z.unknown(),
        this.communityOptions(lease)
      )
    )
    const outer = recordValue(raw)
    if (!outer || !Array.isArray(outer.entries)) {
      throw new CommunityDataError('ChilloutVR world list response was malformed')
    }
    return parseCvrExploreCandidates({
      ...outer,
      entries: outer.entries.slice(0, COMMUNITY_LIST_MAX_WORLDS)
    })
  }

  async getPlayersOnline(lease: RequestLease): Promise<number | null> {
    const raw = await this.runCommunityRequest(lease, () =>
      this.getExploreDiscovery(
        { kind: 'players-online' },
        z.unknown(),
        this.communityOptions(lease)
      )
    )
    return parseCvrPlayersOnline(raw)
  }

  async getMyGroups(lease: RequestLease): Promise<CommunityList<CommunityGroup>> {
    const raw = await this.runCommunityRequest(lease, () =>
      this.get('/groups', z.unknown(), this.communityOptions(lease))
    )
    const parsed = parseCvrGroups(raw, true, COMMUNITY_MY_GROUPS_MAX)
    if (!parsed) throw new CommunityDataError('ChilloutVR group list response was malformed')
    return parsed
  }

  // ── Unfriend, block and unblock (one confirmed message for one person) ──────
  // The writes go over /users/ws like CVRX's (RequestType 8, 30, 31). The socket
  // gives no reply, so "sent" is the most VRX can know; FRIEND_LIST_UPDATED
  // then refreshes the roster after an unfriend.

  captureSocialLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async getBlocked(userId: string, lease: RequestLease): Promise<boolean | null> {
    const id = this.socialUserId(userId)
    const raw = await this.readSharedUser(id, lease)
    const record = recordValue(raw)
    if (!record || typeof record.id !== 'string' || record.id.toLowerCase() !== id) {
      throw new SocialDataError('ChilloutVR user response was malformed')
    }
    return typeof record.isBlocked === 'boolean' ? record.isBlocked : null
  }

  unfriend(userId: string, lease: RequestLease): Promise<void> {
    return this.sendSocial(lease, userId, (pipeline, id) => pipeline.unfriend(id))
  }

  block(userId: string, lease: RequestLease): Promise<void> {
    return this.sendSocial(lease, userId, (pipeline, id) => pipeline.block(id))
  }

  unblock(userId: string, lease: RequestLease): Promise<void> {
    return this.sendSocial(lease, userId, (pipeline, id) => pipeline.unblock(id))
  }

  /**
   * Send on the current account's socket only; a closed socket sends nothing.
   * Like a friend action's frame, it names someone other than the signed-in
   * user and waits out a 429 cooldown rather than going out during one.
   */
  private sendSocial(
    lease: RequestLease,
    userId: string,
    send: (pipeline: CvrPipeline, id: string) => boolean
  ): Promise<void> {
    try {
      const id = this.socialUserId(userId)
      if (id === this.accountId?.toLowerCase()) {
        throw new SocialDataError('Not available for the signed-in user')
      }
      assertRequestLease(lease)
      const cooldown = this.admission.cooldownRemainingMs
      if (cooldown > 0) throw new CVRRateLimitError(cooldown)
      // Every session boundary stops or replaces the pipeline, so the one here
      // belongs to the lease's account.
      const pipeline = lease.generation === this.sessionGeneration ? this.pipeline : null
      if (pipeline === null || !send(pipeline, id)) throw new SocialNotSentError()
      return Promise.resolve()
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
  }

  private socialUserId(userId: string): string {
    if (!isCommunityUserId('chilloutvr', userId)) {
      throw new SocialDataError('Invalid ChilloutVR user id')
    }
    return userId.toLowerCase()
  }

  // ── Game favorites (the user's own ChilloutVR categories) ───────────────────
  // CVRX's requests: the categories once per sign-in, a category's worlds page
  // by page, and one assign with the item's whole list. VRX reads the item's
  // categories right before it writes, so one set in the game is never dropped.

  captureFavoritesLease(): RequestLease {
    return this.sessionRequestLease()
  }

  /** The categories each friend has, from the roster and VRX's own writes. */
  friendFavoriteGroups(): ReadonlyMap<string, readonly string[]> {
    return this.friendCategories
  }

  async readGameFavorites(
    lease: RequestLease,
    priority: RequestPriority = 'background'
  ): Promise<GameFavoritesRead> {
    const options = { ...this.communityOptions(lease), priority }
    const groups = parseCvrCategories(
      await this.runCommunityRequest(lease, () => this.get('/categories', z.unknown(), options))
    )
    const worlds = new Map<string, GameFavoriteMembership[]>()
    const worldEvidence: ExploreWorldEvidence[] = []
    reading: for (const group of groups.world) {
      let pages = 1
      for (let page = 0; page < pages && page < CVR_FAVORITE_PAGES_MAX; page++) {
        const raw = await this.runCommunityRequest(lease, () =>
          this.getExploreDiscovery(
            { kind: 'category-worlds', categoryId: group.key, page },
            z.unknown(),
            options
          )
        )
        const outer = recordValue(raw)
        if (!outer || !Array.isArray(outer.entries)) {
          throw new GameFavoritesDataError('ChilloutVR category worlds were malformed')
        }
        const total = outer.totalPages
        pages = typeof total === 'number' && Number.isInteger(total) && total > 0 ? total : 1
        for (const world of parseCvrExploreCandidates(outer)) {
          const memberships = worlds.get(world.worldId)
          if (memberships) {
            if (!memberships.some((m) => m.key === group.key)) {
              memberships.push({ key: group.key, entryId: null })
            }
            continue
          }
          if (worldEvidence.length >= GAME_FAVORITE_WORLDS_MAX) break reading
          worlds.set(world.worldId, [{ key: group.key, entryId: null }])
          worldEvidence.push({ ...world, sourceOrder: worldEvidence.length })
        }
      }
    }
    const friendKeys = new Set(groups.friend.map((group) => group.key))
    const friends = new Map<string, GameFavoriteMembership[]>()
    for (const [id, categories] of this.friendCategories) {
      const keys = categories.filter((key) => friendKeys.has(key))
      if (keys.length > 0)
        friends.set(
          id,
          keys.map((key) => ({ key, entryId: null }))
        )
    }
    return { oneGroupPerItem: false, groups, friends, worlds, worldEvidence }
  }

  async writeGameFavorite(
    change: GameFavoriteChange,
    lease: RequestLease
  ): Promise<GameFavoriteMembership[]> {
    const { kind, group, on, groups } = change
    if (!isGameFavoriteId('chilloutvr', kind, change.id) || !isCvrUserCategory(kind, group.key)) {
      throw new GameFavoritesDataError('Invalid ChilloutVR favorite')
    }
    const id = change.id.toLowerCase()
    const generation = this.sessionGeneration
    // Read the item's categories now. CVRX uses the copy it read last; VRX
    // reads again so a category set in the game since then is kept.
    const raw = await this.runCommunityRequest(lease, () =>
      kind === 'friend'
        ? this.get(`/users/${encodeURIComponent(id)}`, z.unknown(), this.communityOptions(lease))
        : this.getExploreDiscovery(
            { kind: 'world', worldId: id },
            z.unknown(),
            this.communityOptions(lease)
          )
    )
    const fresh = parseCvrItemCategories(raw, id)
    if (fresh === null) {
      throw new GameFavoritesDataError('ChilloutVR did not say which categories this has')
    }
    const kept = fresh.filter((key) => isCvrUserCategory(kind, key))
    const next = on ? [...new Set([...kept, group.key])] : kept.filter((key) => key !== group.key)
    if (next.length !== kept.length) {
      // CVRX sends the same route and body. A write is never sent twice on its own.
      await this.runCommunityRequest(lease, () =>
        this.post(
          '/categories/assign',
          { Uuid: id, CategoryType: kind === 'friend' ? 'Friends' : 'Worlds', Categories: next },
          z.unknown(),
          { ...this.communityOptions(lease), retry: 'none' }
        )
      )
    }
    if (kind === 'friend' && generation === this.sessionGeneration) {
      this.friendCategories.set(id, next)
    }
    const known = new Set(groups.map((g) => g.key))
    return next.filter((key) => known.has(key)).map((key) => ({ key, entryId: null }))
  }

  // ── Account notes (the user's private note on a friend) ─────────────────────
  // A read and a write each follow a user action; a write is never resent.

  captureNoteLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async readAccountNote(userId: string, lease: RequestLease): Promise<string | null> {
    const id = this.communityUserId(userId)
    // Always a new read, since a save must see what the account holds now; the
    // full profile and block check that follow may use the same answer.
    const raw = await this.runCommunityRequest(lease, () =>
      this.userReads.fresh(lease.generation, id, () => this.readUser(id, lease))
    )
    return parseAccountNoteReply(raw, id, (left, right) => left.toLowerCase() === right)
  }

  async writeAccountNote(userId: string, note: string, lease: RequestLease): Promise<void> {
    const id = this.communityUserId(userId)
    // CVRX sends the same route and body.
    await this.runCommunityRequest(lease, () =>
      this.post(
        `/users/${encodeURIComponent(id)}/note`,
        { note },
        z.unknown(),
        this.communityOptions(lease)
      )
    )
  }

  private communityUserId(userId: string): string {
    if (!isCommunityUserId('chilloutvr', userId)) {
      throw new CommunityDataError('Invalid ChilloutVR user id')
    }
    return userId.toLowerCase()
  }

  // ── Own profile (read when the editor opens, written on Save) ───────────────

  captureOwnProfileLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async getOwnProfile(lease: RequestLease): Promise<OwnProfile> {
    const accountId = this.accountId
    if (accountId === null) throw new CVRAuthError()
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(`/users/${encodeURIComponent(accountId)}`, z.unknown(), this.communityOptions(lease))
    )
    const profile = parseCvrOwnProfile(raw, accountId)
    if (!profile) throw new OwnProfileDataError('ChilloutVR profile response was malformed')
    return profile
  }

  async saveOwnProfile(changes: OwnProfileChanges, lease: RequestLease): Promise<null> {
    // CVRX sends each field as its own form to `/users/self`; VRX does the
    // same, one request per changed field, in the shared line, never resent.
    const fields: Array<[string, string]> = []
    if (changes.bio !== undefined) fields.push(['ProfileBio', changes.bio])
    if (changes.pronouns !== undefined) fields.push(['ProfilePronouns', changes.pronouns])
    for (const [name, value] of fields) {
      await this.runCommunityRequest(lease, () =>
        this.postForm('/users/self', { [name]: value }, z.unknown(), this.communityOptions(lease))
      )
    }
    // The reply carries no profile; the service keeps what was sent.
    return null
  }

  private communityOptions(lease: RequestLease): AdapterRequestOptions {
    return {
      lease,
      priority: 'interactive',
      // A read is never resent on its own, and a 429 stops a list's paging;
      // the user can press again.
      retry: 'none',
      // A missing person, world or avatar is an ordinary answer; only sign-in
      // failures count.
      recordCircuitFailure: 'auth'
    }
  }

  private readUser(id: string, lease: RequestLease): Promise<unknown> {
    return this.get(`/users/${encodeURIComponent(id)}`, z.unknown(), this.communityOptions(lease))
  }

  /** The person's record, or one a note, profile or block check read under 30 s ago. */
  private readSharedUser(id: string, lease: RequestLease): Promise<unknown> {
    return this.runCommunityRequest(lease, () =>
      this.userReads.shared(lease.generation, id, () => this.readUser(id, lease))
    )
  }

  private async runCommunityRequest<T>(lease: RequestLease, request: () => Promise<T>): Promise<T> {
    try {
      const value = await request()
      assertRequestLease(lease)
      return value
    } catch (error) {
      if (lease.isCurrent() && error instanceof CVRAuthError) {
        this.handleDataAuthFailure(error)
      }
      throw error
    }
  }

  private captureSessionLease(): RequestLease {
    const generation = this.sessionGeneration
    return {
      generation,
      signal: this.sessionAbort.signal,
      isCurrent: () => generation === this.sessionGeneration
    }
  }

  getFriends(): Promise<FriendRoster> {
    return this.rosterRefresh.get(this.captureSessionLease())
  }

  private async readFriends(hooks?: RosterReadHooks): Promise<FriendRoster> {
    this.assertDurableSession()
    // Static roster only (VRX-57); live presence arrives via the pipeline below.
    // The list is one request and rests on nothing saved, so a change that
    // lands before it is sent needs no second read.
    const firstRequestSent = hooks?.startsEmpty()
    const generation = this.sessionGeneration
    const requestSequence = ++this.friendNamesRequestSequence
    let result: { friends: Friend[]; skippedRecords: number; categories: Map<string, string[]> }
    try {
      result = await fetchCvrFriends((path, schema) =>
        this.get(path, schema, { retry: 'none', beforeDispatch: firstRequestSent })
      )
    } catch (error) {
      // A replacement account needs a fresh caller-owned operation.
      if (generation !== this.sessionGeneration) {
        throw new Error('Session ended') // eslint-disable-line preserve-caught-error -- the previous account's error stays behind the session boundary
      }

      // The data path is where a dead session surfaces (VRX-190): getAuthStatus
      // trusts the session without re-authing, so a 401 here IS the signal that
      // the accessKey died — clear it so the UI reflects logged-out, then let
      // the error propagate for the "couldn't load" state.
      if (error instanceof CVRAuthError) {
        // Dead access key on the data path — clear the session AND tell the
        // renderer, which has no other signal that auth changed out of band, so
        // the Accounts card stops showing a stale "connected" (VRX-195). A 403
        // is confirmed against /users/auth first (handleDataAuthFailure).
        this.handleDataAuthFailure(error)
      }
      throw error
    }

    // Check staleness before normalization errors or returning account data.
    if (generation !== this.sessionGeneration) {
      throw new Error('Session ended')
    }

    // Everything was dropped as malformed → surface an error rather than a
    // misleading empty list (UI shows "couldn't load", not "no friends"), the
    // same rule as VrcAdapter.getFriends. A total fetch failure already throws.
    if (result.skippedRecords > 0 && result.friends.length === 0) {
      throw new CVRNetworkError(
        `Failed to normalize CVR friends (skippedRecords=${result.skippedRecords})`
      )
    }

    // Public callers coalesce. Retain the internal ordering fence so an older
    // successful read can never overwrite the
    // name cache established by a newer SUCCESSFUL request — track the highest
    // committed sequence, not the highest started one, so a failed newer
    // request can't forbid the only successful roster from populating names.
    if (requestSequence > this.friendNamesCommittedSequence) {
      this.friendNamesCommittedSequence = requestSequence
      this.friendNames.clear()
      for (const friend of result.friends) {
        this.friendNames.set(friend.platformUserId, friend.displayName)
      }
      this.friendCategories.clear()
      for (const [id, categories] of result.categories) this.friendCategories.set(id, categories)
    }
    return {
      friends: result.friends,
      completeness: result.skippedRecords === 0 ? 'complete' : 'partial'
    }
  }

  /**
   * Who was in an instance, from the instance read presence enrichment
   * already made. Cache only: this never asks ChilloutVR for anything. Null
   * when that read has not answered, failed, or carried no member list.
   */
  instanceMembers(
    instanceId: string
  ): Array<{ platformUserId: string; displayName: string }> | null {
    return this.instanceResolver.peek(instanceId)?.members ?? null
  }

  /** Resolve an id-only CVR presence entry against the latest REST roster. */
  resolveFriendName(platformUserId: string): string | null {
    return this.friendNames.get(platformUserId) ?? null
  }
  /**
   * Resolve full instance details on demand (VRX-59) — the detail-panel path.
   * CVR-only; not part of IPlatformAdapter and not yet exposed over IPC (VRChat
   * has no equivalent yet). Unresolvable (private/hidden/gone/API failure)
   * REJECTS (`Promise<InstanceInfo>` has no null); the enrichment path is the
   * one with graceful-null semantics.
   */
  async getInstanceDetails(instanceId: string): Promise<InstanceInfo> {
    for (;;) {
      this.assertDurableSession()
      const generation = this.sessionGeneration
      const requestSequence = ++this.instanceResolutionRequestSequence
      let resolved: ResolvedCvrInstance | null
      try {
        resolved = await this.instanceResolver.resolve(instanceId, { priority: 'interactive' })
      } catch (error) {
        // Only the session that issued this request owns its outcome.
        if (generation !== this.sessionGeneration) {
          throw new Error('Session ended') // eslint-disable-line preserve-caught-error -- the previous account's error stays behind the session boundary
        }
        if (error instanceof CVRAuthError) this.handleDataAuthFailure(error)
        throw error
      }
      if (generation !== this.sessionGeneration) throw new Error('Session ended')
      if (resolved === null) {
        throw new CVRNetworkError('CVR instance is private or could not be resolved')
      }
      this.latestInteractiveResolutionSequence.set(instanceId, requestSequence)
      // Keep a newer interactive answer available to the presence path while
      // an older background refresh settles. It is pruned by the next full
      // snapshot that omits this id, but must survive a temporary absence while
      // the older request is still able to settle.
      this.lastResolvedInstances.set(instanceId, resolved)
      const access = parseCvrPrivacy(resolved.privacy)
      return {
        // True world id when the API supplied one; the instance id otherwise
        // (same fallback the WS path uses — keys stay consistent either way).
        worldId: resolved.worldId ?? instanceId,
        instanceId,
        worldName: resolved.worldName ?? resolved.instanceName,
        thumbnailUrl: resolved.worldImageUrl,
        type: access.type,
        openness: access.openness,
        ...(access.opennessUnknown === true ? { opennessUnknown: true } : {}),
        isGroup: access.isGroup,
        // Group identity comes from the REST instance detail (live-verified 2026-08-12).
        groupName: resolved.groupName,
        groupId: resolved.groupId,
        groupImageUrl: resolved.groupImageUrl,
        region: null,
        userCount: resolved.playerCount
      }
    }
  }
  buildJoinUrl(instance: InstanceInfo, mode: JoinMode): string | null {
    return buildCvrJoinUrl(instance.instanceId, mode)
  }
  selfInvite(): Promise<void> {
    return Promise.reject(new Error('CvrAdapter.selfInvite not supported on ChilloutVR'))
  }

  /**
   * Reconnect the live socket now if it is open (main calls this after the
   * computer wakes from sleep, when a socket can look open but be dead). Uses
   * the pipeline's normal backoff and 429 cooldown; no-op without a session.
   */
  reconnectNow(): void {
    this.pipeline?.reconnectNow()
  }

  subscribe(handler: (event: AdapterEvent) => void): Unsubscribe {
    this.subscribers.add(handler)
    // One shared pipeline for all subscribers; started on the first, stopped
    // when the last leaves (the socket is a per-ACCOUNT resource, not per-view).
    // Mirrors VrcAdapter.subscribe (VRX-146c). Without a proven session there is
    // nothing to connect with; signing in or validating one starts the pipeline.
    if (this.validated) {
      this.pipeline ??= this.createPipeline()
      this.pipeline.start()
    }

    let active = true
    return () => {
      if (!active) return
      active = false
      this.subscribers.delete(handler)
      if (this.subscribers.size === 0) {
        this.pipeline?.stop()
        this.pipeline = null
        // A resolution landing after the pipeline stops must not re-emit the
        // dead connection's roster to a future subscriber (VRX-59): the next
        // connect delivers a fresh full set anyway (CVR ONLINE_FRIENDS).
        this.lastSnapshot = null
        this.pendingResolutions.clear()
      }
    }
  }

  /** A restored session cannot reach the live socket until ACCESS_KEY re-auth
   *  has proved it during this launch. Fresh-login sessions are already proven. */
  protected override pipelineHeaders(): Record<string, string> | null {
    if (!this.validated) return null
    return super.pipelineHeaders()
  }

  /** A pipeline object is stamped with the account generation that created it. */
  private createPipeline(): CvrPipeline {
    const generation = this.sessionGeneration
    return new CvrPipeline({
      onUpgradeRateLimited: (retryAfter) => this.admission.rateLimited(retryAfter),
      // A refused socket alone doesn't prove the key is dead; one sign-in check
      // decides, so VRX doesn't sit on "Connecting" with a revoked key.
      onUpgradeRefused: () => {
        if (generation !== this.sessionGeneration) return
        if (this.socketRefusalCheckedGeneration === generation) return
        this.socketRefusalCheckedGeneration = generation
        this.confirmSessionOnce()
      },
      cooldownUntil: () => this.admission.cooldownUntil,
      headersProvider: () => Promise.resolve(this.pipelineHeaders()),
      onEvent: (event) => this.handlePipelineEvent(event, generation),
      socketFactory:
        this.live?.socketFactory ??
        (() => {
          throw new Error('CvrAdapter: no socketFactory wired for the live pipeline')
        }),
      log: this.live?.log
    })
  }

  /**
   * Pipeline events pass through UNLESS they're presence snapshots, which get
   * world enrichment (VRX-59): emit immediately with whatever the resolver
   * cache already knows (never delay presence on network I/O), then resolve any
   * unseen instance ids and RE-EMIT the enriched snapshot as answers land.
   * Snapshots are idempotent full-sets, so re-emits are safe by contract.
   */
  private handlePipelineEvent(event: AdapterEvent, generation = this.sessionGeneration): void {
    if (generation !== this.sessionGeneration) return
    if (
      event.type === 'roster-changed' ||
      (event.type === 'connection' && event.health === 'live')
    ) {
      this.rosterRefresh.invalidate()
    }

    if (event.type === 'connection' && event.platform === 'chilloutvr') {
      // Every socket boundary invalidates the enrichment source, including
      // `live`: a resolution from the previous connection must never re-emit
      // its old full set into the fresh baseline window.
      this.lastSnapshot = null
      this.pendingResolutions.clear()
      this.emit(event)
      if (event.health === 'live') this.warmFriendNames()
      return
    }
    if (event.type !== 'presence-snapshot' || event.platform !== 'chilloutvr') {
      this.emit(event)
      return
    }
    this.lastSnapshot = event
    this.emit(this.enrichSnapshot(event))
    this.kickResolutions(event, generation)
  }

  /** Patch entries with any CACHED resolution — synchronous, cache-only. */
  private enrichSnapshot(snapshot: PresenceSnapshotEvent): PresenceSnapshotEvent {
    const currentInstanceIds = new Set(
      snapshot.entries.flatMap((entry) =>
        entry.instance == null ? [] : [entry.instance.instanceId]
      )
    )
    for (const instanceId of this.lastResolvedInstances.keys()) {
      if (!currentInstanceIds.has(instanceId)) {
        this.lastResolvedInstances.delete(instanceId)
      }
    }
    // The request-order maps also receive ids that never enriched (for example
    // a failed first lookup), so prune them independently of the value cache.
    for (const instanceId of this.latestBackgroundResolutionSequence.keys()) {
      if (!currentInstanceIds.has(instanceId)) {
        this.latestBackgroundResolutionSequence.delete(instanceId)
      }
    }
    for (const instanceId of this.latestInteractiveResolutionSequence.keys()) {
      if (!currentInstanceIds.has(instanceId)) {
        this.latestInteractiveResolutionSequence.delete(instanceId)
      }
    }

    return {
      ...snapshot,
      entries: snapshot.entries.map((entry) => {
        if (entry.instance == null) return entry
        const instanceId = entry.instance.instanceId
        const resolved = this.instanceResolver.peek(instanceId)
        const preferInteractive = this.hasNewerInteractiveResolution(instanceId)
        if (resolved != null && !preferInteractive) {
          this.lastResolvedInstances.set(instanceId, resolved)
        } else if (resolved === null && !preferInteractive) {
          this.lastResolvedInstances.delete(instanceId)
        }
        const retained = this.lastResolvedInstances.get(instanceId)
        // Usually the newer interactive result is retained above. If the id
        // left the full snapshot while that lookup settled, there is no
        // retained value to protect on re-entry; use its valid resolver cache
        // rather than degrading to the wire fallback indefinitely.
        const enrichment =
          preferInteractive && retained !== undefined
            ? retained
            : resolved === undefined
              ? retained
              : resolved
        if (enrichment == null) {
          // Unresolved: keep the wire values — the creator-set Instance.Name
          // stays as the UI's world-line fallback (VRX-59 UX; display strips
          // the (#…) suffix). FriendAlerts independently nulls it for alert
          // copy via the worldId===instanceId unresolved marker, so the label
          // can never reach a notification body.
          return entry
        }
        return { ...entry, instance: this.mergeResolved(entry.instance, enrichment) }
      })
    }
  }

  /** Resolved fields win where present; WS values remain the fallback. Privacy
   *  stays the WS value — it's fresher than a cached REST read. */
  private mergeResolved(instance: InstanceInfo, resolved: ResolvedCvrInstance): InstanceInfo {
    return {
      ...instance,
      // Defense in depth (VRX-240): carry the unknown-openness flag EXPLICITLY
      // like the two construction sites (CvrPipeline WS parse + getInstanceDetails)
      // instead of relying on the spread alone — a re-emit must never silently
      // drop the flag on an instance the parser degraded.
      ...(instance.opennessUnknown === true ? { opennessUnknown: true } : {}),
      worldId: resolved.worldId ?? instance.worldId,
      // Only resolver world.name is authoritative; instanceName is a label.
      worldName: resolved.worldName,
      thumbnailUrl: resolved.worldImageUrl ?? instance.thumbnailUrl,
      userCount: resolved.playerCount ?? instance.userCount,
      // Group identity comes from the REST instance detail (live-verified 2026-08-12).
      groupName: resolved.groupName,
      groupId: resolved.groupId,
      groupImageUrl: resolved.groupImageUrl
    }
  }

  /** True when an interactive result started after the latest background refresh. */
  private hasNewerInteractiveResolution(instanceId: string): boolean {
    return (
      (this.latestInteractiveResolutionSequence.get(instanceId) ?? 0) >
      (this.latestBackgroundResolutionSequence.get(instanceId) ?? 0)
    )
  }

  /**
   * Fire resolution for every DISTINCT unseen instance id in the snapshot; when
   * any resolution yields data, re-enrich + re-emit the CURRENT last snapshot
   * (which may be newer than the one that kicked this — fine: enrichment is
   * per-instance-id, not per-snapshot). Non-auth failures resolve null and are
   * negative-cached inside the resolver; if stale enrichment was displayed
   * during that refresh, re-emit the wire fallback once failure is known.
   */
  private kickResolutions(snapshot: PresenceSnapshotEvent, generation: number): void {
    if (this.admission.cooldownRemainingMs > 0) return
    const unseen = new Set<string>()
    for (const entry of snapshot.entries) {
      if (entry.instance == null) continue
      const id = entry.instance.instanceId
      if (this.instanceResolver.peek(id) === undefined && !this.pendingResolutions.has(id)) {
        unseen.add(id)
      }
    }
    for (const id of unseen) {
      const requestSequence = ++this.instanceResolutionRequestSequence
      this.latestBackgroundResolutionSequence.set(id, requestSequence)
      this.pendingResolutions.add(id)
      void this.instanceResolver
        .resolve(id)
        .then((resolved) => {
          if (generation !== this.sessionGeneration || this.lastSnapshot === null) {
            return
          }
          // Only re-emit if the id is still present in the current snapshot.
          const relevant = this.lastSnapshot.entries.some((e) => e.instance?.instanceId === id)
          if (!relevant) return
          // The resolver permits an interactive lookup to bypass this pending
          // refresh. If that newer lookup won, this older completion must not
          // replace its enrichment (including by caching null on failure).
          if (this.hasNewerInteractiveResolution(id)) return
          if (resolved === null && !this.lastResolvedInstances.delete(id)) return
          this.emit(this.enrichSnapshot(this.lastSnapshot))
        })
        .catch((error: unknown) => {
          if (generation !== this.sessionGeneration) return
          if (error instanceof CVRAuthError) {
            // Presence already emitted from the wire, so background enrichment
            // degrades without crashing the roster path. The dead key still
            // invalidates the session; treating it as "private" would leave the
            // UI falsely connected.
            this.handleDataAuthFailure(error)
          }
        })
        .finally(() => {
          if (generation === this.sessionGeneration) this.pendingResolutions.delete(id)
        })
    }
  }

  /** Fan an event out to all live subscribers — one throwing handler must not
   *  starve the others. Used by the pipeline AND for out-of-band signals like
   *  `auth-invalidated` (VRX-195). */
  private emit(event: AdapterEvent): void {
    for (const subscriber of this.subscribers) {
      try {
        subscriber(event)
      } catch (err) {
        this.live?.log?.('warn', 'cvr adapter: subscriber threw', {
          message: err instanceof Error ? err.message : String(err)
        })
      }
    }
  }

  private adoptSession(
    credentials: CVRCredentials,
    restartPipeline = true,
    identityRetained = false
  ): void {
    this.sessionEndedByPlatform = false
    this.session = credentials
    this.setCredentials(credentials)
    this.displayName = credentials.username
    this.accountId = null
    this.validated = false
    // A same-account rotation keeps its identity, so account-scoped state
    // (note revisions, the linked-profile lease) stays valid.
    if (!identityRetained) this.live?.onIdentity?.(null)
    this.bumpSessionGeneration(restartPipeline, identityRetained)
  }

  private persist(): boolean {
    if (!this.session) return false
    try {
      this.store.save(this.session, this.accountId)
      return true
    } catch {
      return false
    }
  }

  private isLoginOperationCurrent(operationGeneration: number): boolean {
    return operationGeneration === this.loginOperationGeneration
  }

  /**
   * The result of a sign-in or imported-session request that got no answer.
   * The log line is fixed text: raw exception fields can carry request
   * context and must never reach the log.
   */
  private unansweredSignIn(
    operationGeneration: number,
    error: unknown,
    logLine: string
  ): LoginResult {
    if (!this.isLoginOperationCurrent(operationGeneration)) return this.supersededLoginResult()
    this.live?.log?.('warn', logLine)
    return { ok: false, needs2fa: false, error: signInFailure(error) }
  }

  private supersededLoginResult(): LoginResult {
    return { ok: false, needs2fa: false, error: 'unexpected_response' }
  }

  /** A successful login must survive restart; discard an unpersisted session. */
  private persistenceFailure(): LoginResult {
    this.clearSessionState(false, false)
    try {
      this.store.delete()
    } catch {
      /* best-effort cleanup after a failed save */
    }
    this.live?.log?.('warn', 'cvr adapter: credential persistence failed')
    return {
      ok: false,
      needs2fa: false,
      error: CREDENTIAL_PERSISTENCE_FAILED,
      sessionCleared: true
    }
  }

  clearSession(): void {
    if (this.store.signOut) this.store.signOut()
    else this.store.delete()
    this.sessionEndedByPlatform = false
    this.clearSessionState()
    this.emit({ type: 'auth-invalidated', platform: 'chilloutvr' })
  }

  private clearSessionState(restartPipeline = true, cancelLoginOperations = true): void {
    if (cancelLoginOperations) {
      this.loginOperationGeneration += 1
      this.loginAbort.abort()
    }
    this.session = null
    this.setCredentials(null)
    this.displayName = null
    this.accountId = null
    this.validated = false
    this.live?.onIdentity?.(null)
    this.bumpSessionGeneration(restartPipeline)
  }

  /**
   * Data-path auth failure. A 401 (or missing credentials) means the access key
   * is dead: sign out at once. A 403 can also be a permission denial on one
   * resource (a private instance, a discovery route), so it signs out only if
   * a reauth with the same key is also rejected. Network trouble or an
   * unreadable reply keeps the session. At most one confirming reauth runs per
   * session, so repeated 403s cannot hammer /users/auth (VRX-190).
   */
  private handleDataAuthFailure(error: CVRAuthError): void {
    if (error.status !== 403) {
      this.invalidateSession(true)
      return
    }
    this.confirmSessionOnce()
  }

  /**
   * Ask /users/auth, at most once per session, whether the key still works:
   * after a 403, or after the live socket's upgrade is refused (401 or 403),
   * which may concern only the socket. A rejected key signs out; anything
   * else keeps the session.
   */
  private confirmSessionOnce(): void {
    if (this.forbiddenConfirmedGeneration === this.sessionGeneration) return
    // Stamped before the request: once per session whatever the answer, so a
    // check that got no usable answer cannot repeat on every later 403.
    this.forbiddenConfirmedGeneration = this.sessionGeneration
    this.forbiddenCheckInFlight ??= this.confirmSessionAfterForbidden().finally(() => {
      this.forbiddenCheckInFlight = null
    })
  }

  private async confirmSessionAfterForbidden(): Promise<void> {
    const checked = this.session
    if (!checked || !this.validated) return
    const generation = this.sessionGeneration
    let response: Response
    try {
      response = await this.authenticateRaw(1, checked.username, checked.accessKey, {
        priority: 'background',
        recordCircuitFailure: false,
        lease: this.captureSessionLease()
      })
    } catch {
      return
    }
    if (this.session !== checked || generation !== this.sessionGeneration) {
      await response.body?.cancel().catch(() => {})
      return
    }
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => {})
      if (this.session === checked) this.invalidateSession(true)
      return
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      return
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      return
    }
    if (this.session !== checked || generation !== this.sessionGeneration) return
    const parsed = cvrCurrentUserSchema.safeParse(body)
    if (!parsed.success) return
    const { username, accessKey } = parsed.data.data
    if (!isValidCvrSession(username, accessKey)) {
      this.invalidateSession(true)
      return
    }
    if (accessKey === checked.accessKey && username === checked.username) return
    // CVR rotated the key on reauth: adopt and persist it exactly as restore
    // validation does, or the old key would die under the running session.
    // The same account keeps its roster, notes and dialogs (identityRetained).
    const sameAccount = username === checked.username && parsed.data.data.userId === this.accountId
    this.adoptSession({ username, accessKey }, false, sameAccount)
    this.displayName = username
    this.accountId = parsed.data.data.userId
    if (!this.persist()) {
      this.persistenceFailure()
      this.emit({ type: 'auth-invalidated', platform: 'chilloutvr' })
      return
    }
    this.validated = true
    this.forbiddenConfirmedGeneration = this.sessionGeneration
    this.live?.onIdentity?.(this.accountId)
    this.restartPipeline()
  }

  /** Automatic 401 invalidation is best-effort on disk: the dead session must
   * still be removed from memory and announced when safeStorage is unavailable. */
  private invalidateSession(emit: boolean): void {
    // Automatic invalidation clears only the old session. A newer interactive
    // login may still be awaiting its response and must remain eligible to
    // install the replacement. Explicit clearSession cancels it.
    this.clearSessionState(true, false)
    // ChilloutVR ended it, not the user: the app says so until a sign-in or sign-out.
    this.sessionEndedByPlatform = true
    try {
      this.store.delete()
    } catch {
      /* ignore — nothing recoverable to do */
    }
    if (emit) this.emit({ type: 'auth-invalidated', platform: 'chilloutvr' })
  }

  private warmFriendNames(): void {
    if (this.rosterWarmStarted || this.admission.cooldownRemainingMs > 0) return
    this.rosterWarmStarted = true
    const generation = this.sessionGeneration
    // Name warming is best-effort and never delays the socket. getFriends fences
    // its cache write; this generation check also makes the warm's result a no-op
    // after an account switch. A failure re-opens the gate for the next live edge.
    void this.getFriends().catch(() => {
      if (generation === this.sessionGeneration) this.rosterWarmStarted = false
    })
  }

  protected override onCircuitOpened(): void {
    this.live?.log?.(
      'warn',
      'cvr adapter: three requests in a row failed; pausing requests for a minute'
    )
  }

  /**
   * Stop the socket with no replacement. A stopped pipeline emits nothing
   * more, so without the report the last "live" would stand after a sign-out.
   */
  private stopPipeline(): void {
    if (this.pipeline === null) return
    this.pipeline.stop()
    this.pipeline = null
    this.emit({ type: 'connection', platform: 'chilloutvr', health: 'down' })
  }

  /** Start a replacement only for a session proven during this launch. */
  private restartPipeline(): void {
    if (this.subscribers.size === 0 || !this.validated) {
      this.stopPipeline()
      return
    }
    this.pipeline?.stop()
    this.pipeline = this.createPipeline()
    this.pipeline.start()
  }

  /** Reset every account-scoped cache and replace a running socket pipeline. */
  private bumpSessionGeneration(restartPipeline = true, identityRetained = false): void {
    this.sessionAbort.abort()
    this.rosterRefresh.clear()
    this.userReads.clear()
    this.sessionAbort = new AbortController()
    this.sessionGeneration += 1
    this.friendNames.clear()
    this.friendCategories.clear()
    this.friendNamesRequestSequence = 0
    this.friendNamesCommittedSequence = 0
    this.instanceResolver.clear()
    this.lastResolvedInstances.clear()
    this.lastSnapshot = null
    this.pendingResolutions.clear()
    this.instanceResolutionRequestSequence = 0
    this.latestBackgroundResolutionSequence.clear()
    this.latestInteractiveResolutionSequence.clear()
    this.rosterWarmStarted = false
    this.live?.onSessionBoundary?.({ identityRetained })

    if (restartPipeline) {
      this.restartPipeline()
    } else {
      this.stopPipeline()
    }
  }

  private status(state: AuthStatus['state']): AuthStatus {
    return {
      platform: 'chilloutvr',
      state,
      accountId: state === 'authenticated' ? this.accountId : null,
      displayName: state === 'authenticated' ? this.displayName : null,
      ...(state === 'unauthenticated' && this.sessionEndedByPlatform
        ? { endedByPlatform: true as const }
        : {})
    }
  }
}
