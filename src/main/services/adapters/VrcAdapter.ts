import { RosterRefresh, type RosterReadHooks } from './RosterRefresh'
import { UserReadShare } from './UserReadShare'
import { ApiAdmissionController } from './ApiAdmissionController'
import { z } from 'zod'
import { VRC_API_BASE } from '@shared/constants'
import {
  AUTH_IDENTITY_UNAVAILABLE,
  CREDENTIAL_PERSISTENCE_FAILED,
  SESSION_IMPORT_NOT_FOUND,
  SESSION_IMPORT_REJECTED
} from '@shared/types'
import type {
  AuthStatus,
  Credentials,
  Friend,
  InstanceInfo,
  JoinMode,
  LoginResult,
  TwoFactorMethod
} from '@shared/types'
import type { FriendRoster, Unsubscribe } from './IPlatformAdapter'
import type { AdapterEvent } from '@shared/types'
import type { AdapterRequestOptions } from './BaseAdapter'
import { assertRequestLease, type RequestLease, type AvatarRequestLease } from './RequestLease'
import {
  AuthError,
  AuthSessionPendingError,
  isNotFoundStatus,
  NetworkError,
  RateLimitError,
  RequestCancelledError,
  RequestQueueFullError,
  signInFailure
} from './errors'
import { VRC_USER_AGENT, VrcApiClient } from './VrcApiClient'
import { VrcPipeline, type PipelineSocket } from './vrchat/VrcPipeline'
import { fetchFriends } from './vrchat/fetchFriends'
import { toBucketSets, type VrcCurrentUserBucketSets } from './vrchat/parsePresence'
import { fetchWorldMetadata } from './vrchat/fetchWorldMetadata'
import { fetchGroupMetadata } from './vrchat/fetchGroupMetadata'
import { WorldResolver, type WorldMeta, type WorldSnapshotEntry } from './vrchat/WorldResolver'
import {
  createGroupResolver,
  type GroupMeta,
  type GroupResolver,
  type GroupSnapshotEntry
} from './vrchat/GroupResolver'
import { buildJoinUrl as buildVrcJoinUrl } from './vrchat/buildJoinUrl'
import { hasUnsafeCredentialCharacters, isValidVrcSessionCookie } from './credentialValidation'
import type {
  ExploreAdapter,
  ExploreRequestContext,
  ExploreRoomEvidence,
  ExploreWorldDetail,
  ExploreWorldEvidence
} from './ExploreAdapter'
import { ExploreDataError } from './ExploreAdapter'
import {
  parseVrcExploreCandidates,
  parseVrcExploreRoom,
  parseVrcExploreWorld
} from './vrchat/parseExplore'
import {
  INSTANCE_OPTIONS_CACHE_MS,
  INSTANCE_OPTIONS_FAILURE_CACHE_MS,
  mapInstanceOptionLabels,
  parseInstanceOptionCatalog,
  parseInstanceOptionIds,
  type InstanceOptionCatalog
} from './vrchat/instanceOptions'
import { AVATAR_LIBRARY_MAX_ITEMS, isAvatarId, type AvatarItem } from '@shared/avatarLibrary'
import {
  AvatarDataError,
  type AvatarLibraryAdapter,
  type OwnAvatarsPage
} from './AvatarLibraryAdapter'
import { parseVrcAvatar, parseVrcAvatarPage } from './vrchat/parseAvatars'
import type { OwnProfile, OwnProfileChanges, OwnStatus } from '@shared/ownProfile'
import { OwnProfileDataError, type OwnProfileAdapter } from './OwnProfileAdapter'
import {
  parseVrcOwnProfile,
  vrcOwnProfileBody,
  vrcOwnStatus,
  vrcOwnUserBody
} from './vrchat/parseOwnProfile'
import { SocialDataError, type SocialActionAdapter } from './SocialActionAdapter'
import { isVrcBlocked, parseVrcBlockList, type VrcBlockList } from './vrchat/parseBlocked'
import { RELATIONSHIP_CACHE_MS } from '@shared/socialActions'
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
import { isVrchatWorldId, type WorldRating, type WorldRatingValue } from '@shared/worldRating'
import {
  FriendActionRefusedError,
  type FriendActionsAdapter,
  type FriendRequestRecord
} from './FriendActionsAdapter'
import type { FriendRequestAnswer } from '@shared/friendActions'
import { isInboxId } from '@shared/inbox'
import {
  CommunityDataError,
  type CommunityAdapter,
  type CommunityList,
  type CommunitySearchPage
} from './CommunityAdapter'
import { parseAccountNoteReply, type AccountNoteAdapter } from './AccountNoteAdapter'
import { HomeWorldIdError, type HomeWorldAdapter } from './HomeWorldAdapter'
import {
  WorldRatingDataError,
  WorldRatingIdError,
  type WorldRatingAdapter
} from './WorldRatingAdapter'
import { parseWorldRatingBody } from './vrchat/parseWorldRating'
import {
  buildVrcGroups,
  GameFavoritesDataError,
  isGameFavoriteId,
  parseVrcAddedFavorite,
  parseVrcFavoriteGroups,
  parseVrcFavoriteLimits,
  parseVrcFriendFavoritePage,
  parseVrcGroupKey,
  parseVrcWorldFavoritePage,
  vrcGroupKey,
  type GameFavoriteChange,
  type GameFavoriteMembership,
  type GameFavoritesAdapter,
  type GameFavoritesRead
} from './GameFavoritesAdapter'
import { GAME_FAVORITE_FRIENDS_MAX, GAME_FAVORITE_WORLDS_MAX } from '@shared/gameFavorites'
import type { RequestPriority } from './ApiAdmissionController'
import {
  parseVrcGroups,
  parseVrcPeople,
  parseVrcPlayersOnline,
  parseVrcProfile,
  parseVrcProfileWorlds
} from './vrchat/parseCommunity'

/**
 * Persistence for the VRChat session cookie (safeStorage-backed in production —
 * VRX-34). INJECTED so `VrcAdapter` stays electron-free and unit-testable; the
 * real store is wired at the call site when the adapter is registered.
 */
export interface VrcCredentialStore {
  load(): string | undefined
  save(cookie: string, accountId: string | null): void
  /** Remove the persisted session so an expired cookie can't survive a restart. */
  delete(): void
}

export interface VrcLiveWiring {
  /** Captures main's location fence when a physical roster read begins. */
  captureRosterRevision?: () => number
  socketFactory?: (url: string) => PipelineSocket
  log?: (level: 'info' | 'warn' | 'debug', message: string, meta?: unknown) => void
  /**
   * Main-process hook for clearing account-scoped consumers such as FriendAlerts.
   * `identityRetained` marks a data-path 401: the same account may only need 2FA
   * again, so it is a session fence, not an account switch.
   */
  onSessionBoundary?: (boundary: { identityRetained: boolean }) => void
  /** Publishes the current platform identity after adapter state settles. */
  onIdentity?: (accountId: string | null) => void
  /** A known VRChat status from a reply, a save or a `user-update`. A read
   *  brings the `ownStatusTicket()` taken as its request was sent. */
  onOwnStatus?: (status: OwnStatus, asOf?: number) => void
  /** Orders reads by when they were sent, so an old answer cannot undo newer news. */
  ownStatusTicket?: () => number
  /**
   * Launch-to-launch copy of world and group names for one account. `load`
   * runs synchronously when an account is published, so the first roster is
   * already enriched; `save` runs debounced after new lookups.
   */
  metadataStore?: VrcMetadataPersistence
}

export interface VrcMetadataPersistence {
  load(accountId: string): { worlds: WorldSnapshotEntry[]; groups: GroupSnapshotEntry[] } | null
  save(
    accountId: string,
    snapshot: { worlds: WorldSnapshotEntry[]; groups: GroupSnapshotEntry[] }
  ): Promise<void> | void
}

/** Coalesces a burst of world/group lookups into one metadata write. */
export const VRC_METADATA_SAVE_DELAY_MS = 5_000

const canonicalVrcUserId = /^usr_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
// No exact legacy-id grammar is evidenced in this codebase (known ones are short
// letters and digits). Keep the fallback conservative and inside the account-id
// grammar AccountSession keys on, so an id VRX cannot keep fails the sign-in
// before anything is saved: 1 to 64 letters, digits, `_` or `-`, and never a
// malformed canonical `usr_` prefix.
const conservativeLegacyVrcUserId = /^(?!usr_)[A-Za-z0-9_-]{1,64}$/
const vrcUserIdSchema = z
  .string()
  .refine((id) => canonicalVrcUserId.test(id) || conservativeLegacyVrcUserId.test(id))
/** Minimal current-user shape we rely on (the API returns much more). */
const currentUserSchema = z.object({
  id: vrcUserIdSchema,
  displayName: z.string(),
  // Optional. A missing or unexpected status must not fail the session check.
  status: z.string().nullish().catch(undefined),
  // Optional optimization evidence: drift must not invalidate an otherwise
  // valid identity, nor turn missing buckets into synthetic offline presence.
  onlineFriends: z.array(z.string()).optional().catch(undefined),
  activeFriends: z.array(z.string()).optional().catch(undefined),
  offlineFriends: z.array(z.string()).optional().catch(undefined)
})
const AUTH_BUCKET_FRESHNESS_MS = 5_000
/** Live-event world lookups in flight at once, the size of one roster batch. */
const MAX_LIVE_WORLD_LOOKUPS = 20
/** The 2FA-required branch of `GET /auth/user`. */
const twoFactorRequiredSchema = z.object({ requiresTwoFactorAuth: z.array(z.string()).min(1) })
const authUserResponseSchema = z.union([twoFactorRequiredSchema, currentUserSchema])
/** VRChat's 2FA verify response — `verified` is the authoritative success signal. */
const twoFactorVerifySchema = z.object({ verified: z.boolean() })
/**
 * GET /auth response — exchanges the session cookie for the Pipeline token
 * (VRX-146). The token IS the authcookie value; the exchange verifies the
 * session server-side. Falls back to the raw cookie value if unavailable.
 */
const authTokenSchema = z.object({ token: z.string() })

const VRC_EXPLORE_CANDIDATE_LIMIT = 12
const EXPLORE_ROOM_ID_LIMIT = 100
const vrcExploreWorldId = /^wrld_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const vrcExploreRoomId = /^[A-Za-z0-9_-]{1,80}(?:~[A-Za-z]+(?:\([A-Za-z0-9_-]{0,160}\))?)*$/

function recordValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function isVrcExploreWorldId(value: string): boolean {
  return vrcExploreWorldId.test(value)
}

function isVrcExploreRoomId(value: string): boolean {
  return value.length <= 1024 && vrcExploreRoomId.test(value)
}

/** VRChat Basic auth: `base64(urlencode(username):urlencode(password))`. */
function basicAuthHeader(username: string, password: string): string {
  const credential = `${encodeURIComponent(username)}:${encodeURIComponent(password)}`
  return `Basic ${Buffer.from(credential).toString('base64')}`
}

/** Pull a single cookie's `name=value` out of a `Set-Cookie` header list. */
function extractCookie(setCookies: string[], name: string): string | null {
  for (const raw of setCookies) {
    const match = raw.match(/^\s*([^=]+)=([^;]+)/)
    const key = match?.[1]
    const value = match?.[2]
    if (key !== undefined && value !== undefined && key.trim() === name) {
      return `${name}=${value}`
    }
  }
  return null
}

/**
 * Pull one `name=value` pair out of a COMBINED Cookie string
 * (`"auth=…; twoFactorAuth=…"`). Distinct from `extractCookie`, which reads
 * Set-Cookie response lines (first pair + attributes).
 */
function cookiePart(cookie: string | null, name: string): string | null {
  if (!cookie) return null
  // Tolerate ';' without the space — every internal producer joins with '; ',
  // but a stricter split here is free insurance against a drifted blob.
  return cookie.split(/;\s*/).find((part) => part.startsWith(`${name}=`)) ?? null
}

/** Map VRChat's `requiresTwoFactorAuth` values to our method (`emailOtp` → email, else authenticator). */
function mapTwoFactorMethod(types: string[]): TwoFactorMethod {
  // Known wire shapes (vrchatapi spec + VRCX's identical fold): TOTP accounts
  // send ['totp','otp'] ('otp' = RECOVERY codes, never email); email-only
  // accounts send ['emailOtp']. A both-methods array is not known to occur;
  // if it ever does, this folds to email — visible and retryable, never a
  // silent wrong-endpoint failure (VRX-229 review).
  return types.some((type) => type.toLowerCase() === 'emailotp') ? 'email' : 'totp'
}

/** Internal control-flow signal that dependency-injected fetchers already propagate. */
class StaleSessionError extends AuthError {
  constructor() {
    super('Session ended')
    this.name = 'StaleSessionError'
  }
}

/**
 * A well-formed VRChat instance location: `wrld_<id>:<instance>[~tags]`. Validated
 * BEFORE the value is interpolated into a request URL path so a crafted instanceId
 * can't carry URL-structural characters (`/ ? # \ %`), whitespace, or control chars
 * and rewrite the authenticated request path (VRX-51 security review). The instance
 * segment legitimately contains `~ ( ) :` — none URL-structural in a path segment —
 * so a denylist of structural characters preserves valid locations.
 */
function isInstanceLocation(location: string): boolean {
  return /^wrld_[A-Za-z0-9_-]+:[^/?#\\\s%]+$/.test(location)
}

/**
 * Concrete VRChat adapter (VRX-157) — direct login + 2FA + session restore.
 *
 * Auth calls use the inherited `rawRequest`, NOT `get`/`post`/`request<T>`, so a
 * wrong password is a clean `401` result — not an `AuthError` plus a circuit-
 * breaker lockout after 3 wrong attempts. Data methods (getFriends, …) are
 * scaffolded as not-yet-implemented and land in later issues (getFriends = VRX-43).
 */
/** VRChat's largest `n` for avatar lists. */
const VRC_AVATAR_PAGE_SIZE = 100

/** Sort for each Explore list (VRCX's world search uses the same ones). */
/** VRChat's page size for favorites, as in the roster reads. */
const VRC_FAVORITE_PAGE = 100

const VRC_WORLD_LIST_SORT: Record<WorldList, string> = {
  new: 'publicationDate',
  updated: 'updated'
}

export class VrcAdapter
  extends VrcApiClient
  implements
    ExploreAdapter,
    AvatarLibraryAdapter,
    CommunityAdapter,
    OwnProfileAdapter,
    SocialActionAdapter,
    AccountNoteAdapter,
    HomeWorldAdapter,
    WorldRatingAdapter,
    GameFavoritesAdapter,
    FriendActionsAdapter
{
  private readonly rosterRefresh = new RosterRefresh(
    (hooks) => this.readFriends(hooks),
    () => this.admission.cooldownRemainingMs,
    () => this.live?.captureRosterRevision?.(),
    () => this.admission.rateLimitRevision
  )
  /** One person's `/users/{id}` answer for the profile and the note check. */
  private readonly userReads = new UserReadShare()
  private sessionAbort = new AbortController()
  private authOperationAbort = new AbortController()
  private cookie: string | null = null
  private displayName: string | null = null
  private accountId: string | null = null
  private pendingTwoFactorMethod: TwoFactorMethod | null = null
  private sessionGeneration = 0
  /** Category and vibe names for the current session. Memory only. */
  private instanceOptionsCache: {
    expiresAt: number
    catalog: InstanceOptionCatalog | null
  } | null = null
  private instanceOptionsFlight: Promise<InstanceOptionCatalog | null> | null = null
  private authBucketRevision = 0
  /** One-use evidence from a successful, durably owner-bound status probe. */
  private freshAuthBuckets: {
    owner: string
    generation: number
    startedAt: number
    buckets: VrcCurrentUserBucketSets
  } | null = null
  /**
   * Single resolver instance — TTL cache persists across getFriends calls (VRX-163).
   * A missing, failing or unreadable world is an ordinary cached answer, so only
   * 401/403 answers feed the shared circuit breaker: a few deleted worlds must
   * not make the whole account look disconnected for a minute.
   */
  private readonly worldResolver = new WorldResolver(
    (worldId) =>
      this.get(`/worlds/${encodeURIComponent(worldId)}`, z.unknown(), {
        retry: 'none',
        recordCircuitFailure: 'auth',
        // Names and pictures only: sign-in, socket and roster reads go first.
        priority: 'background'
      }),
    undefined,
    undefined,
    undefined,
    () => this.scheduleMetadataSave()
  )
  /**
   * WorldIds with an enrichment fetch in flight (the CvrAdapter
   * `pendingResolutions` pattern): `peek()` stays undefined until a resolve
   * COMPLETES, so without this guard two overlapping `getFriends()` calls
   * (launch + an early manual Refresh) would double-fetch every still-unresolved
   * world through the shared 1 req/s slot. Batch-scoped: each kick sweeps its
   * own ids in `finally`, so failed/private worlds become retryable after the
   * negative-cache window (60 s) or at reconcile.
   */
  private readonly pendingWorldResolutions = new Set<string>()
  /** Live-event world lookups in flight; see `kickLiveWorldResolution`. */
  private liveWorldLookups = 0
  /** Worlds waiting for a free live lookup, newest last, at most MAX_LIVE_WORLD_LOOKUPS. */
  private deferredLiveWorlds: string[] = []
  /** VRChat group metadata resolver (VRX-260). TTL-cached, bounded; circuit as worlds. */
  private readonly groupResolver: GroupResolver = createGroupResolver({
    fetcher: (groupId) =>
      this.get(`/groups/${encodeURIComponent(groupId)}`, z.unknown(), {
        retry: 'none',
        recordCircuitFailure: 'auth',
        // Names only, like the world lookups: other reads go first.
        priority: 'background'
      }),
    onChange: () => this.scheduleMetadataSave()
  })
  /** The account and generation whose stored metadata the resolvers hold. */
  private metadataOwner: { accountId: string; generation: number } | null = null
  private metadataSaveTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * GroupIds with an enrichment fetch in flight. Mirrors the world dedupe
   * pattern; batch-scoped so failed/private groups become retryable.
   */
  private readonly pendingGroupResolutions = new Set<string>()

  // ── Live pipeline state (VRX-146) ──────────────────────────────────────────
  private pipeline: VrcPipeline | null = null
  /** The current pipeline's socket is open; false while it connects or retries. */
  private pipelineLive = false
  private readonly subscribers = new Set<(event: AdapterEvent) => void>()
  private authOperationQueue: Promise<void> = Promise.resolve()
  private authOperationSequence = 0
  private activeAuthOperation: number | null = null
  private authOperationCancellationGeneration = 0
  private authPersistencePending = false
  /** True only after the current cookie has been saved with its validated owner. */
  private sessionPersistenceEstablished = false
  /** VRChat refused the session VRX held; cleared by a new session or a sign-out. */
  private sessionEndedByPlatform = false
  /** The user's block list as last read this session (Unfriend or block). */
  private blockList: { generation: number; at: number; list: VrcBlockList } | null = null
  private blockListRead: {
    generation: number
    writes: number
    promise: Promise<VrcBlockList>
  } | null = null
  /** VRX's own block and unblock writes, so a list read across one is not kept. */
  private blockWrites = 0
  /**
   * Set when a Pipeline token exchange 401 invalidated this cookie's session.
   * If the status check still accepts the cookie, a repeat 401 falls back to
   * the raw cookie instead of invalidating again, so the two cannot loop.
   */
  private pipelineExchangeRejected = false

  constructor(
    private readonly credentials: VrcCredentialStore,
    admission?: ApiAdmissionController,
    /**
     * Live-pipeline wiring (VRX-146), injected at the call site so this file
     * stays electron-free: the real socketFactory (ws + User-Agent) and the
     * electron-log bridge live in main/app.ts; tests inject fakes.
     */
    private readonly live?: VrcLiveWiring
  ) {
    super(admission)
    // Session restore — adopt any persisted cookie; tolerate a missing/locked store.
    try {
      const stored = this.credentials.load()
      if (stored && isValidVrcSessionCookie(stored)) this.adoptSession(stored)
    } catch {
      /* no usable persisted session */
    }
  }

  login(creds: Credentials): Promise<LoginResult> {
    return this.runAuthOperation((operationId) => this.performLogin(creds, operationId))
  }

  private async performLogin(creds: Credentials, operationId: number): Promise<LoginResult> {
    // Second leg of a 2FA flow: the renderer re-calls login with the code.
    if (creds.twoFactorCode) return this.verifyTwoFactor(creds.twoFactorCode, operationId)
    if (
      !creds.username ||
      !creds.password ||
      hasUnsafeCredentialCharacters(creds.username) ||
      hasUnsafeCredentialCharacters(creds.password)
    ) {
      return { ok: false, needs2fa: false, error: 'invalid_credentials' }
    }

    // A deliberate login must always reach the wire — background data-call
    // failures can open the shared breaker and fast-fail this as a network
    // error for the 60s window even with correct credentials. Platform parity
    // with CvrAdapter.login (VRX-190; gap caught by CodeRabbit on VRX-189).
    this.resetCircuit()

    let response: Response
    try {
      response = await this.signInRequest(operationId, '/auth/user', () => ({
        method: 'GET',
        headers: {
          Authorization: basicAuthHeader(creds.username, creds.password),
          'User-Agent': VRC_USER_AGENT
        }
      }))
    } catch (error) {
      return this.unansweredSignIn(operationId, error)
    }
    if (!this.isAuthOperationCurrent(operationId)) return this.supersededAuthResult()

    if (response.status === 401) return { ok: false, needs2fa: false, error: 'invalid_credentials' }
    if (!response.ok) return { ok: false, needs2fa: false, error: `http_${response.status}` }

    // The `auth` cookie is needed for the 2FA verify call AND the authed session.
    // Installing it replaces the account boundary immediately — including when
    // the body below says 2FA is still required. Fence and stop the old account's
    // pipeline now; a replacement starts only after the full session persists.
    const authCookie = extractCookie(response.headers.getSetCookie(), 'auth')
    if (authCookie && !isValidVrcSessionCookie(authCookie)) {
      return { ok: false, needs2fa: false, error: 'invalid_credentials' }
    }
    let installedTentativeCookie = false
    if (authCookie) {
      this.authPersistencePending = true
      installedTentativeCookie = true
      this.setCookie(authCookie)
      this.displayName = null
      this.accountId = null
      this.pendingTwoFactorMethod = null
      this.live?.onIdentity?.(null)
      this.bumpSessionGeneration(false)
    }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      if (!this.isAuthOperationCurrent(operationId)) {
        return this.supersededDirectLoginResult(operationId, installedTentativeCookie)
      }
      if (installedTentativeCookie) return this.abandonTentativeSession('bad_response')
      return { ok: false, needs2fa: false, error: 'bad_response' }
    }
    if (!this.isAuthOperationCurrent(operationId)) {
      return this.supersededDirectLoginResult(operationId, installedTentativeCookie)
    }
    const parsed = authUserResponseSchema.safeParse(body)
    if (!parsed.success) {
      if (installedTentativeCookie) return this.abandonTentativeSession('unexpected_response')
      return { ok: false, needs2fa: false, error: 'unexpected_response' }
    }

    if ('requiresTwoFactorAuth' in parsed.data) {
      // A Basic-login 2FA challenge belongs to the attempted account only when
      // that response also issued its auth component. Reusing an older cookie
      // would submit the new account's code against the previous account; with
      // no cookie it would create a prompt that can never verify.
      if (!authCookie) return { ok: false, needs2fa: false, error: 'unexpected_response' }
      // This replacement cookie cannot be persisted until 2FA establishes its
      // owner. Revoke the prior account's disk slot before exposing the prompt,
      // so quitting mid-flow cannot resurrect that account on restart.
      try {
        this.credentials.delete()
      } catch {
        return this.persistenceFailure()
      }
      this.pendingTwoFactorMethod = mapTwoFactorMethod(parsed.data.requiresTwoFactorAuth)
      return { ok: false, needs2fa: true, method: this.pendingTwoFactorMethod }
    }

    // A Basic-login response without a replacement cookie may reuse the
    // current session only when that cookie was already proven to belong to
    // the same account. Otherwise accepting the body would bind the old
    // account's cookie to the new account id and persist a false owner.
    if (!authCookie) {
      if (!this.cookie || this.accountId !== parsed.data.id) {
        return { ok: false, needs2fa: false, error: 'unexpected_response' }
      }
      this.authPersistencePending = true
      this.live?.onIdentity?.(null)
      this.bumpSessionGeneration(false)
    }
    this.displayName = parsed.data.displayName
    this.accountId = parsed.data.id
    if (!this.sessionPersistenceEstablished && !this.persist()) return this.persistenceFailure()
    this.authPersistencePending = false
    this.adoptStoredMetadata()
    this.live?.onIdentity?.(this.accountId)
    this.noteOwnStatus(parsed.data.status)
    this.restartPipeline()
    return { ok: true }
  }

  /**
   * Second leg of a 2FA login (VRX-159): verify the code against the session
   * cookie from the initial `login()` call — no credentials needed, so the
   * renderer can drop the password from memory after the first leg.
   */
  verify2fa(code: string): Promise<LoginResult> {
    return this.runAuthOperation((operationId) => this.verifyTwoFactor(code, operationId))
  }

  /**
   * "Use my sign-in from this PC": a session cookie read from VRCX. It runs as
   * an auth operation like login. The cookie is checked against /auth/user
   * BEFORE it replaces anything, so a dead or unreadable import leaves the
   * current session as it was. A live cookie whose second factor expired
   * becomes the same pending 2FA session a password login produces; otherwise
   * the owner named by VRChat is bound and persisted before any consumer runs.
   */
  importSession(cookie: string): Promise<LoginResult> {
    return this.runAuthOperation((operationId) => this.performImport(cookie, operationId))
  }

  private async performImport(cookie: string, operationId: number): Promise<LoginResult> {
    if (!isValidVrcSessionCookie(cookie) || !cookiePart(cookie, 'auth')) {
      return { ok: false, needs2fa: false, error: SESSION_IMPORT_NOT_FOUND }
    }
    this.resetCircuit()

    let response: Response
    try {
      response = await this.signInRequest(operationId, '/auth/user', () => ({
        method: 'GET',
        headers: { Cookie: cookie, 'User-Agent': VRC_USER_AGENT }
      }))
    } catch (error) {
      return this.unansweredSignIn(operationId, error)
    }
    if (!this.isAuthOperationCurrent(operationId)) return this.supersededAuthResult()
    if (response.status === 401) {
      return { ok: false, needs2fa: false, error: SESSION_IMPORT_REJECTED }
    }
    if (!response.ok) return { ok: false, needs2fa: false, error: `http_${response.status}` }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      if (!this.isAuthOperationCurrent(operationId)) return this.supersededAuthResult()
      return { ok: false, needs2fa: false, error: 'bad_response' }
    }
    if (!this.isAuthOperationCurrent(operationId)) return this.supersededAuthResult()
    const parsed = authUserResponseSchema.safeParse(body)
    if (!parsed.success) return { ok: false, needs2fa: false, error: 'unexpected_response' }

    // From here the imported cookie replaces the account boundary. Nothing
    // below awaits, so no other operation can observe a half-installed session.
    this.authPersistencePending = true
    this.setCookie(cookie)
    this.displayName = null
    this.accountId = null
    this.pendingTwoFactorMethod = null
    this.live?.onIdentity?.(null)
    this.bumpSessionGeneration(false)

    if ('requiresTwoFactorAuth' in parsed.data) {
      // Same rule as a password login's challenge: the previous account's disk
      // slot goes before the prompt shows, so quitting mid-flow cannot bring
      // that account back. The code then verifies against this cookie.
      try {
        this.credentials.delete()
      } catch {
        return this.persistenceFailure()
      }
      this.pendingTwoFactorMethod = mapTwoFactorMethod(parsed.data.requiresTwoFactorAuth)
      return { ok: false, needs2fa: true, method: this.pendingTwoFactorMethod }
    }

    this.displayName = parsed.data.displayName
    this.accountId = parsed.data.id
    if (!this.persist()) return this.persistenceFailure()
    this.authPersistencePending = false
    this.adoptStoredMetadata()
    this.live?.onIdentity?.(this.accountId)
    this.noteOwnStatus(parsed.data.status)
    this.restartPipeline()
    return { ok: true }
  }

  private async verifyTwoFactor(code: string, operationId: number): Promise<LoginResult> {
    // INVARIANT (renderer-enforced, not guarded here): every reachable prompt
    // is preceded on this adapter by login() or getAuthStatus() setting
    // pendingTwoFactorMethod, so the totp default below is dead in practice.
    // Any FUTURE verify2fa caller that doesn't originate from a needs-2fa
    // status or login result would silently reintroduce the VRX-229 misroute
    // for email users — derive the method from the server first.
    const method = this.pendingTwoFactorMethod ?? 'totp'
    // Preserve the auth component before the verify request crosses any await.
    // A restored-session status request can complete with a stale 401 while this
    // operation is in flight; its invalidation must not turn a server-verified
    // 2FA response that only reissues `twoFactorAuth` into a durable cookie with
    // no auth component. The pending marker makes such in-flight status requests
    // report the existing 2FA state instead of clearing this tentative session.
    const retainedAuthCookie = cookiePart(this.cookie, 'auth')
    const verificationCookie = this.cookie
    if (!retainedAuthCookie || !isValidVrcSessionCookie(retainedAuthCookie)) {
      return { ok: false, needs2fa: false, error: 'invalid_credentials' }
    }
    const wasAuthPersistencePending = this.authPersistencePending
    this.authPersistencePending = true
    // VRChat has THREE verify endpoints (docs/api-volatility.md): totp/verify
    // (authenticator codes), emailotp/verify (emailed codes), otp/verify
    // (RECOVERY codes only). Email codes posted to otp/verify are always
    // rejected — that shipped as the VRX-229 bug, blocking every email-2FA
    // user. Contract triple-confirmed 2026-07-28: API reference + live
    // endpoint probe (401 not 404, unauthenticated) + VRCX's verifyEmailOTP.
    const endpoint =
      method === 'email' ? '/auth/twofactorauth/emailotp/verify' : '/auth/twofactorauth/totp/verify'

    let response: Response
    try {
      response = await this.signInRequest(operationId, endpoint, () => ({
        method: 'POST',
        headers: {
          ...(verificationCookie ? { Cookie: verificationCookie } : {}),
          'User-Agent': VRC_USER_AGENT,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ code })
      }))
    } catch (error) {
      if (!this.isAuthOperationCurrent(operationId)) {
        return this.supersededTwoFactorResult(operationId, wasAuthPersistencePending)
      }
      this.restoreTwoFactorVerificationPending(operationId, wasAuthPersistencePending)
      return { ok: false, needs2fa: false, error: signInFailure(error) }
    }
    if (!this.isAuthOperationCurrent(operationId)) {
      return this.supersededTwoFactorResult(operationId, wasAuthPersistencePending)
    }

    if (!response.ok) {
      this.restoreTwoFactorVerificationPending(operationId, wasAuthPersistencePending)
      // A server error says nothing about the code.
      const error = response.status >= 500 ? `http_${response.status}` : 'invalid_2fa_code'
      return { ok: false, needs2fa: false, error }
    }

    // Require VRChat's explicit `verified: true` — a 204, malformed body, or
    // `{ verified: false }` must NOT count as success (it would persist the partial
    // pre-2FA cookie and falsely report login). Stay retryable: don't clear the
    // pending method or persist anything on a failed verify.
    let verifyBody: unknown
    try {
      verifyBody = await response.json()
    } catch {
      if (!this.isAuthOperationCurrent(operationId)) {
        return this.supersededTwoFactorResult(operationId, wasAuthPersistencePending)
      }
      this.restoreTwoFactorVerificationPending(operationId, wasAuthPersistencePending)
      return { ok: false, needs2fa: false, error: 'invalid_2fa_code' }
    }
    if (!this.isAuthOperationCurrent(operationId)) {
      return this.supersededTwoFactorResult(operationId, wasAuthPersistencePending)
    }
    const verified = twoFactorVerifySchema.safeParse(verifyBody)
    if (!verified.success || !verified.data.verified) {
      this.restoreTwoFactorVerificationPending(operationId, wasAuthPersistencePending)
      return { ok: false, needs2fa: false, error: 'invalid_2fa_code' }
    }

    // Completing the second factor may re-issue the `auth` session token — prefer
    // the rotated one if present, else keep the auth PART of the current cookie.
    // The part-extraction matters for the reprompt flow (VRX-173): a restored
    // session cookie is the combined "auth=…; twoFactorAuth=<stale>" string, and
    // falling back to it whole would rebuild a cookie with DUPLICATE twoFactorAuth
    // parts — the stale one winning server-side → an endless reprompt loop.
    const setCookies = response.headers.getSetCookie()
    const authCookie = extractCookie(setCookies, 'auth') ?? retainedAuthCookie
    const twoFactorCookie = extractCookie(setCookies, 'twoFactorAuth')
    const combined = [authCookie, twoFactorCookie].filter((part): part is string => Boolean(part))
    if (combined.length && !isValidVrcSessionCookie(combined.join('; '))) {
      this.restoreTwoFactorVerificationPending(operationId, wasAuthPersistencePending)
      return { ok: false, needs2fa: false, error: 'invalid_credentials' }
    }
    this.authPersistencePending = true
    if (combined.length) this.setCookie(combined.join('; '))
    this.pendingTwoFactorMethod = null

    // A failed refresh must not expose an own-account name cached before this
    // 2FA boundary (including a name from a different prior account).
    this.displayName = null
    this.accountId = null
    this.live?.onIdentity?.(null)
    this.bumpSessionGeneration(false)
    await this.refreshDisplayName('interactive', operationId)
    if (!this.isAuthOperationCurrent(operationId)) {
      return this.supersededTwoFactorResult(operationId, wasAuthPersistencePending, true)
    }
    // A verified second factor is still not a durable authenticated session
    // until the account endpoint establishes its owner. Persisting with a null
    // owner would let an unbound credential reappear after restart.
    if (this.accountId === null) return this.identityUnavailableFailure()
    if (!this.persist()) return this.persistenceFailure()
    this.authPersistencePending = false
    this.adoptStoredMetadata()
    if (this.accountId !== null) this.live?.onIdentity?.(this.accountId)
    this.restartPipeline()
    return { ok: true }
  }

  /**
   * A first-leg 2FA cookie is safe to describe as needing its code. Once an
   * operation has cleared that method, however, its cookie must stay invisible
   * until owner validation and secure persistence finish. Returning `error`
   * would admit the renderer shell, whose authenticated queries could then use
   * the tentative cookie.
   */
  private async awaitTentativeAuthStatus(): Promise<AuthStatus | null> {
    if (this.pendingTwoFactorMethod !== null) {
      return this.status('needs-2fa', this.pendingTwoFactorMethod)
    }
    await this.authOperationQueue
    // All intended terminal paths clear the marker or establish a retryable
    // 2FA method. If an unexpected operation failure leaves it behind, fail
    // closed instead of spinning or exposing the tentative cookie as `error`.
    if (this.authPersistencePending) {
      return this.pendingTwoFactorMethod === null
        ? this.status('unauthenticated')
        : this.status('needs-2fa', this.pendingTwoFactorMethod)
    }
    return null
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const bucketRevision = ++this.authBucketRevision
    this.freshAuthBuckets = null
    for (;;) {
      if (this.authPersistencePending) {
        const tentative = await this.awaitTentativeAuthStatus()
        if (tentative !== null) return tentative
        continue
      }
      if (!this.cookie) return this.status('unauthenticated')
      const generation = this.sessionGeneration
      let statusAsOf: number | undefined
      const startedAt = Date.now()

      let response: Response
      try {
        response = await this.rawRequest(
          `${VRC_API_BASE}/auth/user`,
          () => ({
            method: 'GET',
            headers: { ...this.cookieHeader(), 'User-Agent': VRC_USER_AGENT }
          }),
          {
            priority: 'interactive',
            recordCircuitFailure: false,
            // A 401 on the data path opens the breaker again right after an
            // earlier pause; this check must still learn the session ended.
            ignoreOpenCircuit: true,
            lease: this.captureSessionLease(),
            beforeDispatch: () => {
              statusAsOf = this.live?.ownStatusTicket?.()
            }
          }
        )
      } catch (error) {
        if (this.authPersistencePending) {
          const tentative = await this.awaitTentativeAuthStatus()
          if (tentative !== null) return tentative
          continue
        }
        // A replacement session landed while the request was in flight: retry
        // against it. A logout landed instead: report the current logged-out state.
        if (generation !== this.sessionGeneration) {
          if (this.cookie) continue
          return this.status('unauthenticated')
        }
        // No answer at all (offline, timeout) is the one error a hidden window
        // may re-check; a 429 that outlasted its retries is a refusal.
        return error instanceof NetworkError
          ? { ...this.status('error'), unreachable: true }
          : this.status('error')
      }
      // Fence every response outcome before it can describe or mutate the current
      // session. In particular, an old 401 must never clear a newly logged-in user.
      if (this.authPersistencePending) {
        const tentative = await this.awaitTentativeAuthStatus()
        if (tentative !== null) return tentative
        continue
      }
      if (generation !== this.sessionGeneration) {
        if (this.cookie) continue
        return this.status('unauthenticated')
      }

      // The cookie WE SENT was rejected — the session is dead. Clear it everywhere
      // (memory, VrcApiClient mirror, persisted blob) so session restore can't
      // re-adopt it on the next launch and 401 forever.
      if (response.status === 401) {
        this.invalidateSession()
        return this.status('unauthenticated')
      }
      if (!response.ok) return this.status('error')

      let body: unknown
      try {
        body = await response.json()
      } catch {
        if (this.authPersistencePending) {
          const tentative = await this.awaitTentativeAuthStatus()
          if (tentative !== null) return tentative
          continue
        }
        if (generation !== this.sessionGeneration) {
          if (this.cookie) continue
          return this.status('unauthenticated')
        }
        return this.status('error')
      }
      // response.json() is another account-boundary await: fence it before
      // updating displayName or the pending 2FA method.
      if (this.authPersistencePending) {
        const tentative = await this.awaitTentativeAuthStatus()
        if (tentative !== null) return tentative
        continue
      }
      if (generation !== this.sessionGeneration) {
        if (this.cookie) continue
        return this.status('unauthenticated')
      }

      // The union covers BOTH branches VRChat returns on 200: the current user, or
      // `requiresTwoFactorAuth` when the auth cookie is alive but the twoFactorAuth
      // cookie expired (~weeks). The latter must NOT read as plain unauthenticated —
      // the session is recoverable with just a code, no password (VRX-173).
      const parsed = authUserResponseSchema.safeParse(body)
      // Schema drift is NOT a dead session — the cookie was accepted (2xx), we
      // just couldn't read the reply. Report error without clearing, same as
      // the other unreadable-response branches above (VRX-201).
      if (!parsed.success) return this.status('error')

      if ('requiresTwoFactorAuth' in parsed.data) {
        // Remember the method so a verify2fa() from the reprompt hits the right
        // endpoint (email OTP vs TOTP) — login() isn't part of this flow.
        this.pendingTwoFactorMethod = mapTwoFactorMethod(parsed.data.requiresTwoFactorAuth)
        this.revokeConsumersForTwoFactorReprompt()
        return this.status('needs-2fa', this.pendingTwoFactorMethod)
      }

      this.displayName = parsed.data.displayName
      this.accountId = parsed.data.id
      // The first successful status for a restored cookie backfills its owner.
      // Fresh login/2FA already established this binding, so later status
      // refreshes must not destructively re-write the same durable credential.
      const establishedByThisStatus = !this.sessionPersistenceEstablished
      if (establishedByThisStatus && !this.persist()) {
        this.clearSessionAfterTerminalAuthFailure()
        this.live?.log?.('warn', 'vrc adapter: credential persistence failed')
        return this.status('unauthenticated')
      }
      this.adoptStoredMetadata()
      this.live?.onIdentity?.(this.accountId)
      this.noteOwnStatus(parsed.data.status, statusAsOf)
      // A token-exchange 401 stops the pipeline until this check confirms the session.
      if (establishedByThisStatus || this.pipeline === null) this.restartPipeline()
      this.rememberAuthBuckets(parsed.data, generation, startedAt, bucketRevision)
      return this.status('authenticated')
    }
  }

  private rememberAuthBuckets(
    user: z.infer<typeof currentUserSchema>,
    generation: number,
    startedAt: number,
    bucketRevision: number
  ): void {
    const { onlineFriends, activeFriends, offlineFriends } = user
    if (
      bucketRevision !== this.authBucketRevision ||
      !onlineFriends ||
      !activeFriends ||
      !offlineFriends
    )
      return
    this.freshAuthBuckets = {
      owner: user.id,
      generation,
      startedAt,
      buckets: toBucketSets({ onlineFriends, activeFriends, offlineFriends })
    }
  }

  private takeFreshAuthBuckets(): VrcCurrentUserBucketSets | undefined {
    const evidence = this.freshAuthBuckets
    this.freshAuthBuckets = null
    if (
      !evidence ||
      evidence.owner !== this.accountId ||
      evidence.generation !== this.sessionGeneration
    )
      return undefined
    const age = Date.now() - evidence.startedAt
    return age >= 0 && age <= AUTH_BUCKET_FRESHNESS_MS ? evidence.buckets : undefined
  }

  /** Avatar requests may observe only a cookie whose secure save has settled. */
  override getAuthCookieHeader(): string | null {
    return this.isSessionConsumerReady() ? super.getAuthCookieHeader() : null
  }

  getAvatarRequestLease(): AvatarRequestLease | null {
    if (!this.isSessionConsumerReady()) return null
    const lease = this.captureSessionLease(true)
    return {
      ...lease,
      getCookie: () => {
        assertRequestLease(lease)
        return this.getAuthCookieHeader()
      }
    }
  }

  protected override sessionRequestLease(): RequestLease {
    this.assertDurableSession()
    return this.captureSessionLease(true)
  }

  captureExploreLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async getExploreCandidates(context: ExploreRequestContext): Promise<ExploreWorldEvidence[]> {
    const raw = await this.runExploreRequest(context, () =>
      this.get('/worlds/active?n=12', z.unknown(), this.exploreRequestOptions(context))
    )
    if (!Array.isArray(raw))
      throw new ExploreDataError('VRChat active worlds response was malformed')
    // Slice before parsing: malformed records cannot cause replacement scans or
    // unbounded parser work, and raw source records never escape this method.
    return parseVrcExploreCandidates(raw.slice(0, VRC_EXPLORE_CANDIDATE_LIMIT))
  }

  async getExploreWorld(
    worldId: string,
    context: ExploreRequestContext
  ): Promise<ExploreWorldDetail | null> {
    if (!isVrcExploreWorldId(worldId)) throw new ExploreDataError('Invalid VRChat world id')
    const raw = await this.runExploreRequest(context, () =>
      this.get(
        `/worlds/${encodeURIComponent(worldId)}`,
        z.unknown(),
        this.exploreRequestOptions(context)
      )
    )
    const outer = recordValue(raw)
    if (!outer || !Array.isArray(outer.instances)) {
      throw new ExploreDataError('VRChat world response was malformed')
    }
    const truncated = outer.instances.length > EXPLORE_ROOM_ID_LIMIT
    const detail = parseVrcExploreWorld(
      { ...outer, instances: outer.instances.slice(0, EXPLORE_ROOM_ID_LIMIT) },
      worldId
    )
    if (!detail)
      throw new ExploreDataError('VRChat world response did not match the requested world')
    if (!truncated) return detail
    return {
      ...detail,
      world: {
        ...detail.world,
        visibleRoomCount: { state: 'partial', value: null, source: 'visible-rooms' }
      },
      roomsComplete: false
    }
  }

  async getExploreRoom(
    target: { worldId: string; instanceId: string },
    context: ExploreRequestContext
  ): Promise<ExploreRoomEvidence | null> {
    if (!isVrcExploreWorldId(target.worldId) || !isVrcExploreRoomId(target.instanceId)) {
      throw new ExploreDataError('Invalid VRChat room target')
    }
    const catalog = await this.instanceOptionCatalog(context)
    const raw = await this.runExploreRequest(context, () =>
      this.get(
        `/worlds/${encodeURIComponent(target.worldId)}/${encodeURIComponent(target.instanceId)}`,
        z.unknown(),
        this.exploreRequestOptions(context)
      )
    )
    const outer = recordValue(raw)
    if (
      !outer ||
      outer.worldId !== target.worldId ||
      outer.instanceId !== target.instanceId ||
      (Object.hasOwn(outer, 'id') &&
        outer.id !== target.instanceId &&
        outer.id !== `${target.worldId}:${target.instanceId}`) ||
      (Object.hasOwn(outer, 'location') &&
        outer.location !== `${target.worldId}:${target.instanceId}`)
    ) {
      throw new ExploreDataError('VRChat room response did not match the requested target')
    }
    const evidence = parseVrcExploreRoom(raw, target.worldId, target.instanceId)
    if (!evidence) return null
    const labels = mapInstanceOptionLabels(parseInstanceOptionIds(outer), catalog)
    return { ...evidence, instanceCategory: labels.category, instanceVibes: labels.vibes }
  }

  /**
   * One `GET /instanceOptions` for this session. It does not call
   * `beforeDispatch`, so it stays outside the world job's read cap.
   * The read follows the session lease, not one room job's signal: a closed
   * sheet must not fail another room read that is still waiting on it.
   * A 401, a rate limit, a session cancellation, or a full queue still propagate.
   */
  private async instanceOptionCatalog(
    context: ExploreRequestContext
  ): Promise<InstanceOptionCatalog | null> {
    const now = Date.now()
    if (this.instanceOptionsCache && now < this.instanceOptionsCache.expiresAt) {
      return this.instanceOptionsCache.catalog
    }
    if (this.instanceOptionsFlight) return this.instanceOptionsFlight
    const generation = this.sessionGeneration
    const flight = this.loadInstanceOptions(context, generation).finally(() => {
      if (this.instanceOptionsFlight === flight) this.instanceOptionsFlight = null
    })
    this.instanceOptionsFlight = flight
    return flight
  }

  private rememberInstanceOptions(
    catalog: InstanceOptionCatalog | null,
    ttl: number,
    generation: number
  ): void {
    if (generation !== this.sessionGeneration) return
    this.instanceOptionsCache = { catalog, expiresAt: Date.now() + ttl }
  }

  private async loadInstanceOptions(
    context: ExploreRequestContext,
    generation: number
  ): Promise<InstanceOptionCatalog | null> {
    try {
      const raw = await this.runExploreRequest(context, () =>
        this.get('/instanceOptions', z.unknown(), {
          lease: context.lease,
          priority: context.priority,
          retry: 'none',
          recordCircuitFailure: false
        })
      )
      const catalog = parseInstanceOptionCatalog(raw)
      this.rememberInstanceOptions(
        catalog,
        catalog ? INSTANCE_OPTIONS_CACHE_MS : INSTANCE_OPTIONS_FAILURE_CACHE_MS,
        generation
      )
      return catalog
    } catch (error) {
      if (error instanceof AuthError && error.status === 403) {
        this.rememberInstanceOptions(null, INSTANCE_OPTIONS_FAILURE_CACHE_MS, generation)
        return null
      }
      if (
        error instanceof AuthError ||
        error instanceof RateLimitError ||
        error instanceof RequestCancelledError ||
        error instanceof RequestQueueFullError
      ) {
        throw error
      }
      this.rememberInstanceOptions(null, INSTANCE_OPTIONS_FAILURE_CACHE_MS, generation)
      return null
    }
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
      if (context.lease.isCurrent() && error instanceof AuthError && error.status === 401) {
        this.invalidateDataPathSession()
      }
      throw error
    }
  }

  // ── Avatar library (user-initiated reads and one switch at a time) ──────────

  captureAvatarLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async getOwnAvatars(lease: RequestLease): Promise<OwnAvatarsPage> {
    const avatars: AvatarItem[] = []
    const seen = new Set<string>()
    let complete = true
    for (let offset = 0; offset < AVATAR_LIBRARY_MAX_ITEMS; offset += VRC_AVATAR_PAGE_SIZE) {
      const query = new URLSearchParams({
        user: 'me',
        releaseStatus: 'all',
        sort: 'updated',
        order: 'descending',
        n: String(VRC_AVATAR_PAGE_SIZE),
        offset: String(offset)
      })
      const raw = await this.runCommunityRequest(lease, () =>
        this.get(`/avatars?${query.toString()}`, z.unknown(), this.communityOptions(lease))
      )
      const page = parseVrcAvatarPage(raw)
      if (!page) throw new AvatarDataError('VRChat avatar list response was malformed')
      if (page.skipped > 0) complete = false
      for (const avatar of page.avatars) {
        if (seen.has(avatar.avatarId)) continue
        seen.add(avatar.avatarId)
        avatars.push(avatar)
      }
      if (page.received < VRC_AVATAR_PAGE_SIZE) return { avatars, complete }
    }
    return { avatars, complete: false }
  }

  async getCurrentAvatar(lease: RequestLease): Promise<AvatarItem | null> {
    const accountId = this.accountId
    if (accountId === null) return null
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(
        `/users/${encodeURIComponent(accountId)}/avatar`,
        z.unknown(),
        this.communityOptions(lease)
      )
    )
    const avatar = parseVrcAvatar(raw)
    // An unreadable reply is a failed load, never "wearing nothing".
    if (!avatar) throw new AvatarDataError('Malformed VRChat current avatar')
    return avatar
  }

  async getAvatarDetails(avatarId: string, lease: RequestLease): Promise<AvatarItem | null> {
    if (!isAvatarId('vrchat', avatarId)) throw new AvatarDataError('Invalid VRChat avatar id')
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(
        `/avatars/${encodeURIComponent(avatarId)}`,
        z.unknown(),
        this.communityOptions(lease)
      )
    )
    const avatar = parseVrcAvatar(raw)
    return avatar?.avatarId === avatarId ? avatar : null
  }

  async switchAvatar(avatarId: string, lease: RequestLease): Promise<void> {
    if (!isAvatarId('vrchat', avatarId)) throw new AvatarDataError('Invalid VRChat avatar id')
    await this.runCommunityRequest(lease, () =>
      this.put(`/avatars/${encodeURIComponent(avatarId)}/select`, z.unknown(), {
        ...this.communityOptions(lease),
        // A write is never sent twice on its own; the user can press again.
        retry: 'none'
      })
    )
  }

  // ── Friend actions (one press, one write, never resent) ─────────────────────

  captureFriendActionLease(): RequestLease {
    return this.sessionRequestLease()
  }

  /** VRChat friend actions are REST requests; the admission line handles the rest. */
  canSendFriendAction(): boolean {
    return true
  }

  /**
   * Accept answers the friend-request notification
   * (`PUT /auth/user/notifications/{id}/accept`); decline hides it
   * (`PUT /auth/user/notifications/{id}/hide`), as VRChat and VRCX do.
   */
  async answerFriendRequest(
    record: FriendRequestRecord,
    answer: FriendRequestAnswer,
    lease: RequestLease
  ): Promise<void> {
    if (!isInboxId(record.sourceId)) {
      throw new FriendActionRefusedError('Invalid VRChat notification id')
    }
    const verb = answer === 'accept' ? 'accept' : 'hide'
    await this.friendWrite(
      lease,
      'PUT',
      `/auth/user/notifications/${encodeURIComponent(record.sourceId)}/${verb}`
    )
  }

  /** `POST /user/{id}/friendRequest`, no body, as VRCX sends it. */
  async sendFriendRequest(userId: string, lease: RequestLease): Promise<void> {
    if (!isCommunityUserId('vrchat', userId) || userId === this.accountId) {
      throw new FriendActionRefusedError('Not a VRChat user VRX can send a request to')
    }
    await this.friendWrite(lease, 'POST', `/user/${encodeURIComponent(userId)}/friendRequest`)
  }

  private async friendWrite(
    lease: RequestLease,
    method: 'PUT' | 'POST',
    path: string
  ): Promise<void> {
    const status = await this.sendWrite(method, path, {
      lease,
      priority: 'interactive',
      // A write is never sent twice on its own; the user can press again.
      retry: 'none'
    })
    assertRequestLease(lease)
    if (status >= 200 && status < 300) return
    if (status === 401) {
      if (lease.isCurrent()) this.invalidateDataPathSession()
      throw new AuthError(undefined, status)
    }
    if (status >= 400 && status < 500) {
      throw new FriendActionRefusedError(`VRChat refused the friend action (HTTP ${status})`)
    }
    throw new NetworkError(`HTTP ${status}`)
  }

  // ── Home world (one user-pressed write at a time) ───────────────────────────

  captureHomeWorldLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async setHomeWorld(worldId: string, lease: RequestLease): Promise<void> {
    if (!isHomeWorldId('vrchat', worldId)) throw new HomeWorldIdError('Invalid VRChat world id')
    const accountId = this.accountId
    if (accountId === null) throw new AuthError()
    // VRCX sends the same one-field update to the signed-in user.
    await this.runCommunityRequest(lease, () =>
      this.putJson(
        `/users/${encodeURIComponent(accountId)}`,
        { homeLocation: worldId },
        z.unknown(),
        {
          ...this.communityOptions(lease),
          // A write is never sent twice on its own; the user can press again.
          retry: 'none'
        }
      )
    )
  }

  // ── World rating (the signed-in user's own like or dislike) ───────────────
  // A read follows a world sheet opening. A write follows one button press
  // and is never sent twice on its own.

  captureWorldRatingLease(): RequestLease {
    return this.sessionRequestLease()
  }

  getWorldRating(worldId: string, lease: RequestLease): Promise<WorldRating> {
    return this.worldRating(worldId, lease, 'GET')
  }

  setWorldRating(
    worldId: string,
    value: WorldRatingValue,
    lease: RequestLease
  ): Promise<WorldRating> {
    return this.worldRating(worldId, lease, 'PUT', value)
  }

  deleteWorldRating(worldId: string, lease: RequestLease): Promise<WorldRating> {
    return this.worldRating(worldId, lease, 'DELETE')
  }

  private async worldRating(
    worldId: string,
    lease: RequestLease,
    method: 'GET' | 'PUT' | 'DELETE',
    value?: WorldRatingValue
  ): Promise<WorldRating> {
    if (!isVrchatWorldId(worldId)) throw new WorldRatingIdError('Invalid VRChat world id')
    const path = `/worlds/${encodeURIComponent(worldId)}/rating`
    const options = { ...this.communityOptions(lease), retry: 'none' as const }
    const raw = await this.runCommunityRequest(lease, () => {
      if (method === 'GET') return this.get(path, z.unknown(), options)
      if (method === 'PUT') return this.putJson(path, { value }, z.unknown(), options)
      return this.delete(path, z.unknown(), options)
    })
    const parsed = parseWorldRatingBody(raw)
    if (!parsed.ok) throw new WorldRatingDataError('Malformed world rating')
    return parsed.value
  }

  // ── Community reads (profiles, search, lists, players online, groups) ───────
  // Read-only; each one follows a user action and waits in the shared line.

  captureCommunityLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async getProfile(userId: string, lease: RequestLease): Promise<PersonProfile | null> {
    if (!isCommunityUserId('vrchat', userId)) throw new CommunityDataError('Invalid VRChat user id')
    let raw: unknown
    try {
      raw = await this.runCommunityRequest(lease, () =>
        this.userReads.shared(lease.generation, userId, () => this.readUser(userId, lease))
      )
    } catch (error) {
      // Only VRChat saying "no such user" means the person is gone.
      if (isNotFoundStatus(error)) return null
      throw error
    }
    const profile = parseVrcProfile(raw)
    // A reply VRX can't read is a failed load, never a missing person.
    if (profile?.userId !== userId) throw new CommunityDataError('Malformed VRChat profile')
    return profile
  }

  async getProfileWorlds(
    userId: string,
    lease: RequestLease
  ): Promise<CommunityList<CommunityWorld>> {
    if (!isCommunityUserId('vrchat', userId)) throw new CommunityDataError('Invalid VRChat user id')
    const query = new URLSearchParams({
      userId,
      releaseStatus: 'public',
      sort: 'updated',
      order: 'descending',
      n: String(COMMUNITY_PROFILE_MAX_ITEMS)
    })
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(`/worlds?${query.toString()}`, z.unknown(), this.communityOptions(lease))
    )
    const parsed = parseVrcProfileWorlds(raw)
    if (!parsed) throw new CommunityDataError('VRChat world list response was malformed')
    return parsed
  }

  async getProfileGroups(
    userId: string,
    lease: RequestLease
  ): Promise<CommunityList<CommunityGroup>> {
    if (!isCommunityUserId('vrchat', userId)) throw new CommunityDataError('Invalid VRChat user id')
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(
        `/users/${encodeURIComponent(userId)}/groups`,
        z.unknown(),
        this.communityOptions(lease)
      )
    )
    const parsed = parseVrcGroups(raw, null, COMMUNITY_PROFILE_MAX_ITEMS)
    if (!parsed) throw new CommunityDataError('VRChat group list response was malformed')
    return parsed
  }

  async search(query: string, lease: RequestLease): Promise<CommunitySearchPage> {
    const n = String(COMMUNITY_SEARCH_MAX_RESULTS)
    const users = new URLSearchParams({ search: query, n })
    const people = await this.runCommunityRequest(lease, () =>
      this.get(`/users?${users.toString()}`, z.unknown(), this.communityOptions(lease))
    )
    const worlds = new URLSearchParams({
      search: query,
      sort: 'relevance',
      tag: 'system_approved',
      n
    })
    const worldsRaw = await this.runCommunityRequest(lease, () =>
      this.get(`/worlds?${worlds.toString()}`, z.unknown(), this.communityOptions(lease))
    )
    const parsedPeople = parseVrcPeople(people, COMMUNITY_SEARCH_MAX_RESULTS)
    if (!parsedPeople || !Array.isArray(worldsRaw)) {
      throw new CommunityDataError('VRChat search response was malformed')
    }
    return {
      people: parsedPeople.items,
      worlds: parseVrcExploreCandidates(worldsRaw.slice(0, COMMUNITY_SEARCH_MAX_RESULTS))
    }
  }

  async getWorldList(list: WorldList, lease: RequestLease): Promise<ExploreWorldEvidence[]> {
    const query = new URLSearchParams({
      sort: VRC_WORLD_LIST_SORT[list],
      order: 'descending',
      tag: 'system_approved',
      n: String(COMMUNITY_LIST_MAX_WORLDS)
    })
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(`/worlds?${query.toString()}`, z.unknown(), this.communityOptions(lease))
    )
    if (!Array.isArray(raw))
      throw new CommunityDataError('VRChat world list response was malformed')
    return parseVrcExploreCandidates(raw.slice(0, COMMUNITY_LIST_MAX_WORLDS))
  }

  async getPlayersOnline(lease: RequestLease): Promise<number | null> {
    const raw = await this.runCommunityRequest(lease, () =>
      this.get('/visits', z.unknown(), this.communityOptions(lease))
    )
    return parseVrcPlayersOnline(raw)
  }

  async getMyGroups(lease: RequestLease): Promise<CommunityList<CommunityGroup>> {
    const accountId = this.accountId
    if (accountId === null) throw new AuthError()
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(
        `/users/${encodeURIComponent(accountId)}/groups`,
        z.unknown(),
        this.communityOptions(lease)
      )
    )
    const parsed = parseVrcGroups(raw, accountId, COMMUNITY_MY_GROUPS_MAX)
    if (!parsed) throw new CommunityDataError('VRChat group list response was malformed')
    return parsed
  }

  // ── Own profile (read when the editor opens, written on Save) ───────────────

  captureOwnProfileLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async getOwnProfile(lease: RequestLease): Promise<OwnProfile> {
    const accountId = this.accountId
    if (accountId === null) throw new AuthError()
    // The bio lives on the profile, not on `/users/{me}`; one read as VRCX's
    // own editor does, with the pronouns and status alongside it.
    let statusAsOf: number | undefined
    const raw = await this.runCommunityRequest(lease, () =>
      this.get(`/profile/${encodeURIComponent(accountId)}?asSelf=true`, z.unknown(), {
        ...this.communityOptions(lease),
        beforeDispatch: () => {
          statusAsOf = this.live?.ownStatusTicket?.()
        }
      })
    )
    const profile = parseVrcOwnProfile(raw, accountId)
    if (!profile) throw new OwnProfileDataError('VRChat profile response was malformed')
    if (profile.status !== null) this.live?.onOwnStatus?.(profile.status, statusAsOf)
    return profile
  }

  async saveOwnProfile(changes: OwnProfileChanges, lease: RequestLease): Promise<null> {
    const accountId = this.accountId
    if (accountId === null) throw new AuthError()
    const path = encodeURIComponent(accountId)
    // Pronouns and status are user fields; the bio is a profile field. Each
    // PUT goes out only when it carries a change, one after the other in the
    // shared line, and a write is never sent twice on its own.
    const userBody = vrcOwnUserBody(changes)
    if (userBody) {
      await this.runCommunityRequest(lease, () =>
        this.putJson(`/users/${path}`, userBody, z.unknown(), this.communityOptions(lease))
      )
      if (changes.status) this.live?.onOwnStatus?.(changes.status)
    }
    const profileBody = vrcOwnProfileBody(changes)
    if (profileBody) {
      await this.runCommunityRequest(lease, () =>
        this.putJson(`/profile/${path}`, profileBody, z.unknown(), this.communityOptions(lease))
      )
    }
    // Neither reply is the whole editor: main keeps its last read plus what was sent.
    return null
  }

  // ── Unfriend, block and unblock (one confirmed write for one person) ─────────

  captureSocialLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async getBlocked(userId: string, lease: RequestLease): Promise<boolean | null> {
    const id = this.socialUserId(userId)
    return isVrcBlocked(await this.readBlockList(lease), id)
  }

  /**
   * The user's own moderations, asked for the way VRCX asks: the whole list,
   * no filter. The filtered form VRX sent before (`?type=block&targetUserId=`)
   * is not what VRCX sends, and on a real signed-in account its answer showed
   * "signed out". One read serves every profile for RELATIONSHIP_CACHE_MS, so
   * opening several profiles does not repeat it.
   */
  private readBlockList(lease: RequestLease): Promise<VrcBlockList> {
    const kept = this.blockList
    if (
      kept !== null &&
      kept.generation === lease.generation &&
      Date.now() - kept.at < RELATIONSHIP_CACHE_MS
    ) {
      return Promise.resolve(kept.list)
    }
    const writesBefore = this.blockWrites
    const running = this.blockListRead
    // A read that started before VRX's own write can't answer for after it.
    if (
      running !== null &&
      running.generation === lease.generation &&
      running.writes === writesBefore
    ) {
      return running.promise
    }
    const promise: Promise<VrcBlockList> = (async () => {
      const raw = await this.runCommunityRequest(lease, () =>
        this.get('/auth/user/playermoderations', z.unknown(), this.communityOptions(lease))
      )
      const list = parseVrcBlockList(raw)
      if (list === null) throw new SocialDataError('VRChat moderation list response was malformed')
      // A block or unblock VRX sent while this read was out is newer than it.
      if (lease.generation === this.sessionGeneration && this.blockWrites === writesBefore) {
        this.blockList = { generation: lease.generation, at: Date.now(), list }
      }
      return list
    })().finally(() => {
      if (this.blockListRead?.promise === promise) this.blockListRead = null
    })
    this.blockListRead = { generation: lease.generation, writes: writesBefore, promise }
    return promise
  }

  /** Keep the remembered list in step with a block or unblock VRX just sent. */
  private noteBlockWrite(lease: RequestLease, id: string, blocked: boolean): void {
    this.blockWrites += 1
    const kept = this.blockList
    if (kept === null || kept.generation !== lease.generation) return
    const ids = new Set(kept.list.ids)
    if (blocked) ids.add(id)
    else ids.delete(id)
    this.blockList = { ...kept, list: { ids, complete: kept.list.complete } }
  }

  async unfriend(userId: string, lease: RequestLease): Promise<void> {
    const id = this.socialTargetId(userId)
    await this.runCommunityRequest(lease, () =>
      this.delete(
        `/auth/user/friends/${encodeURIComponent(id)}`,
        z.unknown(),
        this.communityOptions(lease)
      )
    )
  }

  async block(userId: string, lease: RequestLease): Promise<void> {
    const id = this.socialTargetId(userId)
    await this.runCommunityRequest(lease, () =>
      this.post(
        '/auth/user/playermoderations',
        { moderated: id, type: 'block' },
        z.unknown(),
        this.communityOptions(lease)
      )
    )
    this.noteBlockWrite(lease, id, true)
  }

  async unblock(userId: string, lease: RequestLease): Promise<void> {
    const id = this.socialTargetId(userId)
    await this.runCommunityRequest(lease, () =>
      this.putJson(
        '/auth/user/unplayermoderate',
        { moderated: id, type: 'block' },
        z.unknown(),
        this.communityOptions(lease)
      )
    )
    this.noteBlockWrite(lease, id, false)
  }

  private socialUserId(userId: string): string {
    if (!isCommunityUserId('vrchat', userId)) throw new SocialDataError('Invalid VRChat user id')
    return userId
  }

  /** The person an Unfriend, Block or Unblock names: never the signed-in user. */
  private socialTargetId(userId: string): string {
    const id = this.socialUserId(userId)
    if (id === this.accountId) throw new SocialDataError('Not available for the signed-in user')
    return id
  }

  // ── Game favorites (the account's own VRChat favorite groups) ───────────────
  // VRCX's requests: the limits, the groups and the favorites once per
  // sign-in; one POST to add and one DELETE to remove, never resent.

  captureFavoritesLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async readGameFavorites(
    lease: RequestLease,
    priority: RequestPriority = 'background'
  ): Promise<GameFavoritesRead> {
    const options = { ...this.communityOptions(lease), priority }
    const limits = parseVrcFavoriteLimits(
      await this.runCommunityRequest(lease, () =>
        this.get('/auth/user/favoritelimits', z.unknown(), options)
      )
    )
    const server = parseVrcFavoriteGroups(
      await this.runCommunityRequest(lease, () =>
        this.get('/favorite/groups?n=50&offset=0', z.unknown(), options)
      )
    )
    const groups = buildVrcGroups(limits, server)

    const friends = new Map<string, GameFavoriteMembership[]>()
    const friendMax = Math.min(
      limits.friend.groups * limits.friend.perGroup,
      GAME_FAVORITE_FRIENDS_MAX
    )
    for (let offset = 0; offset < friendMax; offset += VRC_FAVORITE_PAGE) {
      const query = new URLSearchParams({
        type: 'friend',
        n: String(VRC_FAVORITE_PAGE),
        offset: String(offset)
      })
      const page = await this.runCommunityRequest(lease, () =>
        this.get(`/favorites?${query.toString()}`, z.unknown(), options)
      )
      for (const entry of parseVrcFriendFavoritePage(page)) {
        const memberships = friends.get(entry.userId) ?? []
        memberships.push({ key: vrcGroupKey('friend', entry.groupName), entryId: entry.entryId })
        friends.set(entry.userId, memberships)
      }
      if (!Array.isArray(page) || page.length < VRC_FAVORITE_PAGE) break
    }

    const worlds = new Map<string, GameFavoriteMembership[]>()
    const worldEvidence: ExploreWorldEvidence[] = []
    const typeOf = new Map(groups.world.map((group) => [group.key.split(':')[1], group.key]))
    for (let offset = 0; offset < GAME_FAVORITE_WORLDS_MAX; offset += VRC_FAVORITE_PAGE) {
      const query = new URLSearchParams({ n: String(VRC_FAVORITE_PAGE), offset: String(offset) })
      const page = await this.runCommunityRequest(lease, () =>
        this.get(`/worlds/favorites?${query.toString()}`, z.unknown(), options)
      )
      for (const entry of parseVrcWorldFavoritePage(page)) {
        if (worlds.has(entry.worldId)) continue
        const key = typeOf.get(entry.groupName) ?? vrcGroupKey('world', entry.groupName)
        worlds.set(entry.worldId, [{ key, entryId: entry.entryId }])
      }
      for (const world of parseVrcExploreCandidates(page)) {
        if (worldEvidence.some((known) => known.worldId === world.worldId)) continue
        worldEvidence.push({ ...world, sourceOrder: worldEvidence.length })
      }
      if (!Array.isArray(page) || page.length < VRC_FAVORITE_PAGE) break
    }
    return { oneGroupPerItem: true, groups, friends, worlds, worldEvidence }
  }

  async writeGameFavorite(
    change: GameFavoriteChange,
    lease: RequestLease
  ): Promise<GameFavoriteMembership[]> {
    const { kind, id, group, on, current } = change
    const target = parseVrcGroupKey(group.key)
    if (
      !target ||
      !isGameFavoriteId('vrchat', kind, id) ||
      (kind === 'friend') !== (target.type === 'friend')
    ) {
      throw new GameFavoritesDataError('Invalid VRChat favorite')
    }
    // A write is never sent twice on its own; the user can press again.
    const options: AdapterRequestOptions = { ...this.communityOptions(lease), retry: 'none' }
    if (on) {
      const reply = await this.runCommunityRequest(lease, () =>
        this.post(
          '/favorites',
          { type: target.type, favoriteId: id, tags: [target.name] },
          z.unknown(),
          options
        )
      )
      return [
        ...current.filter((m) => m.key !== group.key),
        { key: group.key, entryId: parseVrcAddedFavorite(reply, id) }
      ]
    }
    // VRCX removes by the friend's or world's own id; the record id from the
    // read is the documented form and is used when VRX has it.
    const entryId = current.find((m) => m.key === group.key)?.entryId ?? id
    await this.runCommunityRequest(lease, () =>
      this.delete(`/favorites/${encodeURIComponent(entryId)}`, z.unknown(), options)
    )
    return current.filter((m) => m.key !== group.key)
  }

  // ── Account notes (the user's private note on a friend) ─────────────────────
  // A read and a write each follow a user action; a write is never resent.

  captureNoteLease(): RequestLease {
    return this.sessionRequestLease()
  }

  async readAccountNote(userId: string, lease: RequestLease): Promise<string | null> {
    if (!isCommunityUserId('vrchat', userId)) throw new CommunityDataError('Invalid VRChat user id')
    // Always a new read, since a save must see what the account holds now; the
    // full profile that follows may use the same answer.
    const raw = await this.runCommunityRequest(lease, () =>
      this.userReads.fresh(lease.generation, userId, () => this.readUser(userId, lease))
    )
    return parseAccountNoteReply(raw, userId, (left, right) => left === right)
  }

  async writeAccountNote(userId: string, note: string, lease: RequestLease): Promise<void> {
    if (!isCommunityUserId('vrchat', userId)) throw new CommunityDataError('Invalid VRChat user id')
    await this.runCommunityRequest(lease, () =>
      this.post(
        '/userNotes',
        { targetUserId: userId, note },
        z.unknown(),
        this.communityOptions(lease)
      )
    )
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

  private readUser(userId: string, lease: RequestLease): Promise<unknown> {
    return this.get(
      `/users/${encodeURIComponent(userId)}`,
      z.unknown(),
      this.communityOptions(lease)
    )
  }

  private async runCommunityRequest<T>(lease: RequestLease, request: () => Promise<T>): Promise<T> {
    try {
      const value = await request()
      assertRequestLease(lease)
      return value
    } catch (error) {
      if (lease.isCurrent() && error instanceof AuthError && error.status === 401) {
        this.invalidateDataPathSession()
      }
      throw error
    }
  }

  private captureSessionLease(requireDurable = false): RequestLease {
    const generation = this.sessionGeneration
    return {
      generation,
      signal: this.sessionAbort.signal,
      isCurrent: () =>
        generation === this.sessionGeneration && (!requireDurable || this.isSessionConsumerReady())
    }
  }

  private authRequestLease(operationId: number): RequestLease {
    return {
      generation: operationId,
      signal: this.authOperationAbort.signal,
      isCurrent: () => this.isAuthOperationCurrent(operationId)
    }
  }

  /** Fence every typed authenticated GET, including paginators and old metadata workers. */
  protected override get<T>(
    path: string,
    schema: z.ZodType<T>,
    options?: AdapterRequestOptions
  ): Promise<T> {
    this.assertDurableSession()
    return super.get(path, schema, options)
  }

  /** Fence every typed authenticated POST at the same main-process boundary. */
  protected override post<T>(
    path: string,
    body: unknown,
    schema: z.ZodType<T>,
    options?: AdapterRequestOptions
  ): Promise<T> {
    this.assertDurableSession()
    return super.post(path, body, schema, options)
  }

  /** Fan an event out to all live subscribers — one throwing handler must not
   *  starve the others. Used by the pipeline AND for out-of-band signals like
   *  `auth-invalidated` (VRX-195). */
  private emit(event: AdapterEvent): void {
    for (const subscriber of this.subscribers) {
      try {
        subscriber(event)
      } catch (err) {
        this.live?.log?.('warn', 'vrc adapter: subscriber threw', {
          message: err instanceof Error ? err.message : String(err)
        })
      }
    }
  }

  getFriends(): Promise<FriendRoster> {
    return this.rosterRefresh.get(this.captureSessionLease())
  }

  private async readFriends(hooks?: RosterReadHooks): Promise<FriendRoster> {
    this.assertDurableSession()
    const generation = this.sessionGeneration
    const rateLimitRevision = this.admission.rateLimitRevision
    let statusAsOf: number | undefined
    // While the socket is still connecting, start from nothing instead of an
    // answer saved before it opens. A read that has asked nothing when the
    // socket goes live already covers the catch-up, so launch reads the list
    // once instead of twice.
    const buckets =
      this.pipeline !== null && !this.pipelineLive ? undefined : this.takeFreshAuthBuckets()
    const firstRequestSent = buckets ? undefined : hooks?.startsEmpty()
    try {
      const result = await fetchFriends(
        (path, schema) => {
          // fetchFriends can issue several pages. Bind every request launch to
          // the account that started this roster so a later durable login
          // cannot lend its cookie to the old paginator.
          if (generation !== this.sessionGeneration) throw new StaleSessionError()
          if (rateLimitRevision !== this.admission.rateLimitRevision) {
            throw new RateLimitError(this.admission.cooldownRemainingMs)
          }
          return this.get(path, schema, {
            retry: 'none',
            beforeDispatch: () => {
              // The own status is in the first answer.
              statusAsOf ??= this.live?.ownStatusTicket?.()
              firstRequestSent?.()
            }
          })
        },
        buckets,
        (status) => {
          // The live connection tells no status that changed while it was down.
          if (generation === this.sessionGeneration) this.noteOwnStatus(status, statusAsOf)
        }
      )
      const { friends, failedPages, skippedRecords } = result
      if (result.presence === 'degraded') {
        throw new NetworkError('Failed to fetch friends (presence=degraded)')
      }
      // If anything failed (page fetches OR schema-drifted records) AND we got
      // nothing, surface an error rather than a misleading empty list (the UI shows
      // "couldn't load" instead of "no friends"). A partial result is still returned
      // as graceful degradation, with a partial marker to preserve cache omissions.
      if ((failedPages > 0 || skippedRecords > 0) && friends.length === 0) {
        // Carry both counters so logs can tell transport failure from pure schema
        // drift (failedPages=0, skippedRecords>0 means the wire was fine).
        throw new NetworkError(
          `Failed to fetch friends (failedPages=${failedPages}, skippedRecords=${skippedRecords})`
        )
      }

      // A replacement account needs a fresh caller-owned operation.
      // Never replay this old roster under its credentials.
      if (generation !== this.sessionGeneration) {
        throw new Error('Session ended')
      }
      const roster = friends.map((friend) => {
        let patched = friend
        const worldCached = this.worldResolver.peek(friend.instance?.worldId ?? null)
        if (worldCached != null) patched = this.withWorldMetadata(patched, worldCached)
        const groupCached = this.groupResolver.peek(friend.instance?.groupId ?? null)
        if (groupCached != null) patched = this.withGroupMetadata(patched, groupCached)
        return patched
      })
      if (!result.rateLimit && rateLimitRevision === this.admission.rateLimitRevision) {
        this.kickWorldMetadata(roster, generation)
        this.kickGroupMetadata(roster, generation)
      }
      return {
        friends: roster,
        completeness: result.completeness,
        ...(result.rateLimit ? { rateLimit: result.rateLimit } : {})
      }
    } catch (error) {
      // Staleness is checked before auth invalidation or any other outcome.
      // The old account's failure is irrelevant to a replacement session; a
      // completed logout aborts instead of manufacturing a second auth failure.
      if (generation !== this.sessionGeneration) {
        throw new Error('Session ended') // eslint-disable-line preserve-caught-error -- the previous account's error stays behind the session boundary
      }

      // A data-path 401 in the roster fetch — the /auth/user buckets probe or a
      // friend page — means the cookie is dead/2FA-expired. Signal the renderer
      // to re-check auth + quarantine so a stale "connected" card flips to reconnect
      // and the stale roster is dropped (VRX-195/197). We do NOT clearSession:
      // VRChat's getAuthStatus is 2FA-aware and decides needs-2fa vs
      // unauthenticated; a blunt clear would force a full re-login. 401 ONLY —
      // a 403 is an ordinary denial on a live session, never an invalidation
      // (VRX-42 boundary rule, same as selfInvite). NetworkError and other
      // failures just propagate untouched.
      if (error instanceof AuthError && error.status === 401) {
        // Ordering exemption: a data-path AuthError may mean only that 2FA
        // expired, so this boundary deliberately retains the current identity.
        this.invalidateDataPathSession()
      }
      throw error
    }
  }

  /**
   * Resolve optional group metadata without delaying the roster. Each answer
   * emits one narrow `group-metadata` event. Consumers apply it only to friends
   * whose current location still names that group, so a late answer cannot replay
   * roster-time presence, location, or profile.
   */
  private kickGroupMetadata(friends: Friend[], generation: number): void {
    if (this.admission.cooldownRemainingMs > 0) return
    const rateLimitRevision = this.admission.rateLimitRevision
    const groupIds = friends.map((friend) => {
      const groupId = friend.instance?.groupId ?? null
      if (groupId === null) return null
      if (this.groupResolver.peek(groupId) !== undefined) return null
      // In-flight dedup: a group already being resolved by an overlapping kick
      // must not be fetched twice through the shared slot.
      if (this.pendingGroupResolutions.has(groupId)) return null
      return groupId
    })
    const kicked = groupIds.filter((id): id is string => id !== null)
    for (const id of kicked) this.pendingGroupResolutions.add(id)
    void fetchGroupMetadata(
      groupIds,
      this.groupResolver,
      undefined,
      (groupId, meta) => {
        if (generation !== this.sessionGeneration) return
        this.emit({
          type: 'group-metadata',
          platform: 'vrchat',
          groupId,
          groupName: meta.name,
          groupImageUrl: meta.iconUrl
        })
      },
      () =>
        generation === this.sessionGeneration &&
        rateLimitRevision === this.admission.rateLimitRevision &&
        this.admission.cooldownRemainingMs === 0,
      (error) => this.handleMetadataFailure(error, generation)
    )
      .catch((error: unknown) => {
        if (this.handleMetadataFailure(error, generation)) return
        this.live?.log?.('warn', 'vrc adapter: group enrichment failed', {
          message: error instanceof Error ? error.message : String(error)
        })
      })
      .finally(() => {
        if (generation !== this.sessionGeneration) return
        // Sweep this current-generation batch so failed/private groups become
        // retryable after the negative-cache window or at reconcile (VRX-258).
        for (const id of kicked) this.pendingGroupResolutions.delete(id)
      })
  }

  /**
   * Resolve optional world metadata without delaying the roster. Each answer
   * emits one narrow metadata event. Consumers apply it only to friends whose
   * current location still names that world, so a late answer cannot replay the
   * roster-time presence, location, or profile.
   */
  private kickWorldMetadata(friends: Friend[], generation: number): void {
    if (this.admission.cooldownRemainingMs > 0) return
    const rateLimitRevision = this.admission.rateLimitRevision
    const worldIds = friends.map((friend) => {
      const worldId = friend.instance?.worldId ?? null
      if (worldId === null) return null
      if (this.worldResolver.peek(worldId) !== undefined) return null
      // In-flight dedup (CodeRabbit, VRX-214): a world already being resolved
      // by an overlapping kick must not be fetched twice through the shared slot.
      if (this.pendingWorldResolutions.has(worldId)) return null
      return worldId
    })
    const kicked = worldIds.filter((id): id is string => id !== null)
    for (const id of kicked) this.pendingWorldResolutions.add(id)
    // Residual auth window (documented in api-volatility.md): getFriends returns
    // before these requests settle, so a background 401 invalidates the session
    // asynchronously after the caller may already have seeded LocationAuthority.
    void fetchWorldMetadata(
      worldIds,
      this.worldResolver,
      undefined,
      (worldId, meta) => {
        if (generation !== this.sessionGeneration) return
        this.emit({
          type: 'world-metadata',
          platform: 'vrchat',
          worldId,
          worldName: meta.name,
          thumbnailUrl: meta.thumbnailUrl
        })
      },
      () =>
        generation === this.sessionGeneration &&
        rateLimitRevision === this.admission.rateLimitRevision &&
        this.admission.cooldownRemainingMs === 0,
      (error) => this.handleMetadataFailure(error, generation)
    )
      .catch((error: unknown) => {
        if (this.handleMetadataFailure(error, generation)) return
        this.live?.log?.('warn', 'vrc adapter: world enrichment failed', {
          message: error instanceof Error ? error.message : String(error)
        })
      })
      .finally(() => {
        if (generation !== this.sessionGeneration) return
        // Sweep this current-generation batch — resolved worlds are now cached
        // (peek excludes them) and failed/private ones become retryable after the
        // 60 s negative-cache window or at reconcile.
        for (const id of kicked) this.pendingWorldResolutions.delete(id)
      })
  }

  private handleMetadataFailure(error: unknown, generation: number): boolean {
    if (generation !== this.sessionGeneration || error instanceof AuthSessionPendingError)
      return true
    if (!(error instanceof AuthError) || error.status !== 401) return false
    // Invalidate immediately, even while another batch worker is still active.
    // Keep the cookie for the existing 2FA-aware status check.
    this.invalidateDataPathSession()
    return true
  }

  private withWorldMetadata<T extends Friend>(friend: T, meta: WorldMeta): T {
    if (friend.instance === null) return friend
    return {
      ...friend,
      instance: {
        ...friend.instance,
        worldName: meta.name,
        thumbnailUrl: meta.thumbnailUrl
      }
    }
  }

  private withGroupMetadata<T extends Friend>(friend: T, meta: GroupMeta): T {
    if (friend.instance === null || friend.instance.groupId === null) return friend
    return {
      ...friend,
      instance: {
        ...friend.instance,
        groupName: meta.name,
        groupImageUrl: meta.iconUrl
      }
    }
  }

  buildJoinUrl(instance: InstanceInfo, mode: JoinMode): string | null {
    // VRChat's URI has no desktop/VR selector; the client's own setting governs.
    void mode
    return buildVrcJoinUrl(instance.worldId, instance.instanceId, instance.region ?? undefined)
  }
  async selfInvite(instanceId: string): Promise<void> {
    // Validate the location BEFORE URL use: a crafted instanceId could otherwise
    // rewrite the authenticated POST path (VRX-51 security review). Callers own
    // when an invite is wanted; a public instance is fine when VRChat is open.
    if (!isInstanceLocation(instanceId)) {
      throw new Error('Invalid instance location')
    }
    this.assertDurableSession()

    // VRChat's location string is the full `worldId:nonce[~tags]` — send it raw
    // (now validated free of URL-structural characters). The Notification response
    // is discarded (returns void); z.unknown() tolerates benign API drift.
    // every authenticated call path must route AuthError through this emit — a dead
    // cookie must never be swallowed as a generic operation failure (VRX-42).
    const generation = this.sessionGeneration
    try {
      // A write: sent once per press and never resent, even after a 429.
      await this.post(`/invite/myself/to/${instanceId}`, {}, z.unknown(), {
        priority: 'interactive',
        retry: 'none',
        // A closed or full instance is an ordinary answer, as for the other
        // pressed actions: three refused invites must not pause every request.
        recordCircuitFailure: 'auth'
      })
      // A replacement session landed while the request was in flight; its outcome
      // belongs to the new identity, not to the caller that issued this one.
      if (generation !== this.sessionGeneration) {
        throw new Error('Session ended')
      }
    } catch (error) {
      // A replacement session that landed during the request owns its own
      // invalidation boundary; do not emit a stale auth-invalidated for it —
      // and don't surface the OLD session's failure either: the caller's
      // session is simply over (same surface as the success-path fence and
      // getFriends' staleness rule).
      if (generation !== this.sessionGeneration) {
        throw new Error('Session ended') // eslint-disable-line preserve-caught-error -- the previous account's error stays behind the session boundary
      }
      // A data-path 401 means the cookie is dead/2FA-expired. Signal the renderer
      // to re-check auth + quarantine so a stale "connected" card flips to reconnect.
      // We do NOT clearSession: getAuthStatus is 2FA-aware and decides needs-2fa vs
      // unauthenticated; a blunt clear would force a full re-login.
      if (error instanceof AuthError && error.status === 401) {
        this.invalidateDataPathSession()
      }
      throw error
    }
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
    // A handler joining during tentative auth or restored-owner validation
    // waits for persistence to settle.
    if (this.isSessionConsumerReady()) {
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
      }
    }
  }

  /** A pipeline object is stamped with the account generation that created it. */
  private createPipeline(): VrcPipeline {
    const generation = this.sessionGeneration
    this.pipelineLive = false
    return new VrcPipeline({
      onUpgradeRateLimited: (retryAfter) => this.admission.rateLimited(retryAfter),
      cooldownUntil: () => this.admission.cooldownUntil,
      tokenProvider: () => this.pipelineToken(),
      onOwnStatus: (status) => {
        if (generation !== this.sessionGeneration) return
        this.live?.onOwnStatus?.(status)
      },
      onEvent: (event) => {
        if (generation !== this.sessionGeneration) return
        this.authBucketRevision += 1
        this.freshAuthBuckets = null
        if (event.type === 'connection') this.pipelineLive = event.health === 'live'
        if (event.type === 'connection' && event.health === 'live') this.rosterRefresh.invalidate()
        this.emit(this.enrichPipelineEvent(event, generation))
      },
      socketFactory:
        this.live?.socketFactory ??
        (() => {
          throw new Error('VrcAdapter: no socketFactory wired for the live pipeline')
        }),
      log: this.live?.log
    })
  }

  /**
   * Pipeline boundary enrichment (VRX-254 + VRX-260): live events carrying a
   * friend in an instance are patched from cached world/group resolvers before
   * emit, and unseen ids kick single background resolutions. This prevents a live
   * location move from clobbering already-resolved metadata with the parser's
   * nulls.
   */
  private enrichPipelineEvent(event: AdapterEvent, generation: number): AdapterEvent {
    if (!('friend' in event) || event.friend.instance === null) return event

    let friend = event.friend
    const instance = friend.instance
    if (instance === null) return event
    const worldId = instance.worldId
    const worldCached = this.worldResolver.peek(worldId)
    if (worldCached != null) {
      friend = this.withWorldMetadata(friend, worldCached)
    } else if (worldCached === undefined && this.admission.cooldownRemainingMs === 0) {
      // Miss: start at most one resolution for this id through the existing
      // deduped, generation-fenced, rate-limited lane.
      this.kickLiveWorldResolution(worldId, generation)
    }
    // A negative-cached world failure has no metadata to patch and must not be re-kicked.

    const groupId = instance.groupId
    if (groupId !== null) {
      const groupCached = this.groupResolver.peek(groupId)
      if (groupCached != null) {
        friend = this.withGroupMetadata(friend, groupCached)
      } else if (groupCached === undefined && this.admission.cooldownRemainingMs === 0) {
        // Miss: start at most one resolution for this id.
        if (!this.pendingGroupResolutions.has(groupId)) {
          this.pendingGroupResolutions.add(groupId)
          void fetchGroupMetadata(
            [groupId],
            this.groupResolver,
            undefined,
            (resolvedGroupId, meta) => {
              if (generation !== this.sessionGeneration) return
              this.emit({
                type: 'group-metadata',
                platform: 'vrchat',
                groupId: resolvedGroupId,
                groupName: meta.name,
                groupImageUrl: meta.iconUrl
              })
            }
          )
            .catch((error: unknown) => {
              if (generation !== this.sessionGeneration) return
              if (error instanceof AuthError && error.status === 401) {
                this.invalidateDataPathSession()
                return
              }
              this.live?.log?.('warn', 'vrc adapter: live group enrichment failed', {
                message: error instanceof Error ? error.message : String(error)
              })
            })
            .finally(() => {
              if (generation === this.sessionGeneration) {
                this.pendingGroupResolutions.delete(groupId)
              }
            })
        }
      }
    }

    return friend === event.friend ? event : { ...event, friend }
  }

  /**
   * Pipeline auth token (VRX-146): exchange the session cookie via GET /auth
   * (verifies the session server-side — the VRCX pattern), falling back to the
   * raw authcookie value when the exchange is unavailable (network error, 5xx,
   * unreadable reply), and null with no session (the pipeline waits and
   * retries; a fresh login is picked up automatically). A 401 means the session
   * itself was rejected: it is invalidated like any data-path 401 and the
   * pipeline stops until the 2FA-aware status check settles the session.
   */
  private async pipelineToken(): Promise<string | null> {
    if (!this.isSessionConsumerReady() || !this.cookie) return null
    const lease = this.captureSessionLease()
    try {
      const response = await this.rawRequest(
        `${VRC_API_BASE}/auth`,
        () => ({
          method: 'GET',
          headers: { ...this.cookieHeader(), 'User-Agent': VRC_USER_AGENT }
        }),
        // The raw-cookie fallback covers a failed exchange. Reconnect attempts
        // during an outage must not open the breaker for the reconcile after.
        { lease, recordCircuitFailure: false }
      )
      if (response.status === 401 && !this.pipelineExchangeRejected) {
        await response.body?.cancel().catch(() => {})
        if (!lease.isCurrent() || lease.signal.aborted) return null
        this.pipelineExchangeRejected = true
        this.invalidateDataPathSession()
        return null
      }
      if (response.ok) {
        const parsed = authTokenSchema.safeParse(await response.json())
        if (!lease.isCurrent() || lease.signal.aborted) return null
        if (parsed.success) {
          this.pipelineExchangeRejected = false
          return parsed.data.token
        }
      }
    } catch {
      /* exchange unavailable — fall back below */
    }
    // Fallback: the raw cookie value after the FIRST `auth=` (both reportedly
    // work; the exchange is preferred as it validates the session first). Split
    // once — the value can itself contain `=` (base64 padding), so slice-join
    // rather than [1], which would truncate it.
    if (!lease.isCurrent() || lease.signal.aborted || !this.isSessionConsumerReady()) return null
    const authPart = cookiePart(this.cookie, 'auth')
    if (!authPart) return null
    const eq = authPart.indexOf('=')
    const value = eq === -1 ? '' : authPart.slice(eq + 1)
    return value !== '' ? value : null
  }

  // ── internals ──────────────────────────────────────────────────────────────
  private runAuthOperation(
    operation: (operationId: number) => Promise<LoginResult>
  ): Promise<LoginResult> {
    // Allocate ownership when the caller starts the operation, not when its
    // queued body eventually runs. A later request immediately supersedes an
    // older in-flight request at its next await fence while the queue still
    // prevents concurrent mutation of the shared cookie/session fields.
    const operationId = ++this.authOperationSequence
    this.authOperationAbort.abort()
    this.authOperationAbort = new AbortController()
    const cancellationGeneration = this.authOperationCancellationGeneration
    const run = async (): Promise<LoginResult> => {
      if (
        cancellationGeneration !== this.authOperationCancellationGeneration ||
        operationId !== this.authOperationSequence
      ) {
        return this.supersededAuthResult()
      }
      this.activeAuthOperation = operationId
      try {
        return await operation(operationId)
      } finally {
        if (this.activeAuthOperation === operationId) this.activeAuthOperation = null
      }
    }
    const result = this.authOperationQueue.then(run)
    this.authOperationQueue = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  private isAuthOperationCurrent(operationId: number): boolean {
    return this.activeAuthOperation === operationId && this.authOperationSequence === operationId
  }

  private isAuthOperationActive(operationId: number): boolean {
    return this.activeAuthOperation === operationId
  }

  /** Do not overwrite a newer operation or an explicit logout's cleared state. */
  private restoreTwoFactorVerificationPending(operationId: number, wasPending: boolean): void {
    if (this.isAuthOperationCurrent(operationId)) this.authPersistencePending = wasPending
  }

  private cancelAuthOperations(): void {
    this.authOperationAbort.abort()
    this.authOperationCancellationGeneration += 1
    this.activeAuthOperation = null
  }

  /**
   * One sign-in request: a password, an imported session, or a code. It is
   * never sent again on its own. A request VRChat asks to slow down ends that
   * try, since resending would only stretch the limit (docs/api-policy.md).
   */
  private signInRequest(
    operationId: number,
    path: string,
    init: () => RequestInit
  ): Promise<Response> {
    return this.rawRequest(`${VRC_API_BASE}${path}`, init, {
      priority: 'interactive',
      lease: this.authRequestLease(operationId),
      retry: 'none'
    })
  }

  /** The result of a password or imported-session sign-in that got no answer. */
  private unansweredSignIn(operationId: number, error: unknown): LoginResult {
    if (!this.isAuthOperationCurrent(operationId)) return this.supersededAuthResult()
    return { ok: false, needs2fa: false, error: signInFailure(error) }
  }

  private supersededAuthResult(): LoginResult {
    return { ok: false, needs2fa: false, error: 'unexpected_response' }
  }

  /** Roll back a superseded direct-login cookie before the queued winner runs. */
  private supersededDirectLoginResult(
    operationId: number,
    installedTentativeCookie: boolean
  ): LoginResult {
    if (installedTentativeCookie && this.isAuthOperationActive(operationId)) {
      this.clearSessionAfterTerminalAuthFailure()
      return {
        ok: false,
        needs2fa: false,
        error: 'unexpected_response',
        sessionCleared: true
      }
    }
    return this.supersededAuthResult()
  }

  /** Restore or clear held 2FA state before the queued winning operation runs. */
  private supersededTwoFactorResult(
    operationId: number,
    wasPending: boolean,
    installedVerifiedSession = false
  ): LoginResult {
    if (!this.isAuthOperationActive(operationId)) return this.supersededAuthResult()
    if (installedVerifiedSession) {
      this.clearSessionAfterTerminalAuthFailure()
      return {
        ok: false,
        needs2fa: false,
        error: 'unexpected_response',
        sessionCleared: true
      }
    }
    this.authPersistencePending = wasPending
    return this.supersededAuthResult()
  }

  private setCookie(cookie: string): void {
    this.sessionEndedByPlatform = false
    this.sessionPersistenceEstablished = false
    this.pipelineExchangeRejected = false
    this.cookie = cookie
    this.setAuthCookie(cookie) // sync to VrcApiClient for the authed get/post path
  }

  private adoptSession(cookie: string): void {
    this.cancelAuthOperations()
    this.authPersistencePending = false
    this.setCookie(cookie)
    this.live?.onIdentity?.(null)
    this.bumpSessionGeneration()
  }

  /**
   * Data-path 401: the cookie may be dead or only need 2FA again, so identity and
   * cookie stay for the 2FA-aware getAuthStatus to decide. In-flight work is
   * fenced by the new generation and the renderer quarantines on auth-invalidated.
   * Not an account switch, so no renderer identity boundary follows.
   *
   * The pipeline stops rather than restarts: a restart would send the rejected
   * cookie straight back to /auth. The renderer's status check on
   * auth-invalidated restarts it once the session is confirmed.
   */
  private invalidateDataPathSession(): void {
    const hadPipeline = this.pipeline !== null
    this.bumpSessionGeneration(false, true)
    // Stopping a running socket already reported it down; say so here too
    // when none was running, so the status never keeps an older "live".
    if (!hadPipeline) this.reportPipelineDown()
    this.emit({ type: 'auth-invalidated', platform: 'vrchat' })
  }

  /**
   * Seed the resolvers once per session generation with this account's stored
   * world and group names. Called only where a durable account is published.
   */
  private adoptStoredMetadata(): void {
    const store = this.live?.metadataStore
    const accountId = this.accountId
    if (!store || accountId === null) return
    const owner = this.metadataOwner
    if (owner?.accountId === accountId && owner.generation === this.sessionGeneration) return
    this.metadataOwner = { accountId, generation: this.sessionGeneration }
    let stored: ReturnType<VrcMetadataPersistence['load']> = null
    try {
      stored = store.load(accountId)
    } catch {
      this.live?.log?.('warn', 'vrc adapter: stored world names unavailable')
    }
    if (stored === null) return
    this.worldResolver.seed(stored.worlds)
    this.groupResolver.seed(stored.groups)
  }

  private scheduleMetadataSave(): void {
    const store = this.live?.metadataStore
    const owner = this.metadataOwner
    if (!store || owner === null || this.metadataSaveTimer !== null) return
    this.metadataSaveTimer = setTimeout(() => {
      this.metadataSaveTimer = null
      // Only the account and generation that owns the resolvers may write.
      if (this.metadataOwner !== owner || this.accountId !== owner.accountId) return
      if (owner.generation !== this.sessionGeneration) return
      const snapshot = {
        worlds: this.worldResolver.snapshot(),
        groups: this.groupResolver.snapshot()
      }
      void Promise.resolve()
        .then(() => store.save(owner.accountId, snapshot))
        .catch(() => this.live?.log?.('warn', 'vrc adapter: saving world names failed'))
    }, VRC_METADATA_SAVE_DELAY_MS)
    this.metadataSaveTimer.unref?.()
  }

  /**
   * Fence every account boundary before replacing or stopping the live pipeline.
   * Any late callback from the stopped object keeps its captured old generation
   * and is dropped by createPipeline's event handler.
   */
  private bumpSessionGeneration(restartPipeline = true, identityRetained = false): void {
    this.sessionAbort.abort()
    this.authBucketRevision += 1
    this.freshAuthBuckets = null
    this.rosterRefresh.clear()
    this.userReads.clear()
    this.blockList = null
    this.blockListRead = null
    this.sessionAbort = new AbortController()
    this.sessionGeneration += 1
    this.instanceOptionsCache = null
    this.instanceOptionsFlight = null
    this.worldResolver.clear()
    this.groupResolver.clear()
    this.metadataOwner = null
    if (this.metadataSaveTimer !== null) clearTimeout(this.metadataSaveTimer)
    this.metadataSaveTimer = null
    // Stale pending ids from the previous generation would suppress the new
    // session's first kick until their in-flight promises settle (both kick
    // paths skip ids already in the set) — drop them with the caches.
    this.pendingGroupResolutions.clear()
    this.pendingWorldResolutions.clear()
    this.liveWorldLookups = 0
    this.deferredLiveWorlds = []
    this.live?.onSessionBoundary?.({ identityRetained })

    if (restartPipeline) {
      this.restartPipeline()
    } else {
      this.stopPipeline()
    }
  }

  /**
   * Look up one world a live event named. At most MAX_LIVE_WORLD_LOOKUPS run
   * at once, so a burst of location changes can never fill the request queue
   * with lookups for places friends have already left. Beyond that the newest
   * worlds wait (oldest dropped) and start as lookups finish; a dropped one is
   * picked up by the next event or roster read.
   */
  private kickLiveWorldResolution(worldId: string, generation: number): void {
    if (this.pendingWorldResolutions.has(worldId)) return
    if (this.liveWorldLookups >= MAX_LIVE_WORLD_LOOKUPS) {
      const waiting = this.deferredLiveWorlds.filter((id) => id !== worldId)
      waiting.push(worldId)
      this.deferredLiveWorlds = waiting.slice(-MAX_LIVE_WORLD_LOOKUPS)
      return
    }
    this.pendingWorldResolutions.add(worldId)
    this.liveWorldLookups += 1
    void fetchWorldMetadata([worldId], this.worldResolver, undefined, (resolvedWorldId, meta) => {
      if (generation !== this.sessionGeneration) return
      this.emit({
        type: 'world-metadata',
        platform: 'vrchat',
        worldId: resolvedWorldId,
        worldName: meta.name,
        thumbnailUrl: meta.thumbnailUrl
      })
    })
      .catch((error: unknown) => {
        if (generation !== this.sessionGeneration) return
        if (error instanceof AuthError && error.status === 401) {
          this.invalidateDataPathSession()
          return
        }
        this.live?.log?.('warn', 'vrc adapter: live world enrichment failed', {
          message: error instanceof Error ? error.message : String(error)
        })
      })
      .finally(() => {
        // A session boundary already reset the counters for the new session.
        if (generation !== this.sessionGeneration) return
        this.pendingWorldResolutions.delete(worldId)
        this.liveWorldLookups -= 1
        while (this.liveWorldLookups < MAX_LIVE_WORLD_LOOKUPS) {
          const next = this.deferredLiveWorlds.pop()
          if (next === undefined) return
          if (this.admission.cooldownRemainingMs > 0) {
            this.deferredLiveWorlds = []
            return
          }
          if (this.worldResolver.peek(next) === undefined) {
            this.kickLiveWorldResolution(next, generation)
          }
        }
      })
  }

  /**
   * Stop the socket with no replacement. A stopped pipeline emits nothing
   * more, so without the report the last "live" would stand after a sign-out
   * or a rejected session until a new socket opens.
   */
  private stopPipeline(): void {
    if (this.pipeline === null) return
    this.pipeline.stop()
    this.pipeline = null
    this.reportPipelineDown()
  }

  private reportPipelineDown(): void {
    this.emit({ type: 'connection', platform: 'vrchat', health: 'down' })
  }

  /**
   * #367: the server says this session's second factor expired. Until verify2fa
   * succeeds it is a restricted 2FA-pending session, not an authenticated one:
   * keep the cookie (its `auth` part is what the verify call needs) and the
   * persisted credential, but revoke everything account-scoped — consumer
   * readiness (REST, avatar and cookie leases), the published identity, and the
   * live pipeline. verifyTwoFactor (or a later authenticated status) rebinds the
   * owner, re-persists, and restarts the pipeline. Idempotent while pending.
   */
  private revokeConsumersForTwoFactorReprompt(): void {
    if (!this.sessionPersistenceEstablished && this.accountId === null) return
    this.sessionPersistenceEstablished = false
    this.displayName = null
    this.accountId = null
    this.live?.onIdentity?.(null)
    this.bumpSessionGeneration(false)
  }

  protected override onCircuitOpened(): void {
    this.live?.log?.(
      'warn',
      'vrc adapter: three requests in a row failed; pausing requests for a minute'
    )
  }

  /** Start a replacement only after a tentative session is durably persisted. */
  private restartPipeline(): void {
    const wasRunning = this.subscribers.size > 0
    if (!wasRunning || !this.isSessionConsumerReady()) {
      this.stopPipeline()
      return
    }
    this.pipeline?.stop()
    this.pipeline = this.createPipeline()
    this.pipeline.start()
  }

  /** Explicit logout is durable-or-fails: do not report a disconnect while the
   * persisted credential could resurrect the account on restart. */
  clearSession(): void {
    this.credentials.delete()
    this.sessionEndedByPlatform = false
    this.clearSessionState()
    this.emit({ type: 'auth-invalidated', platform: 'vrchat' })
  }

  private clearSessionState(restartPipeline = true, cancelAuthOperations = true): void {
    const wasPersistencePending = this.authPersistencePending
    if (cancelAuthOperations) this.cancelAuthOperations()
    this.authPersistencePending = false
    this.sessionPersistenceEstablished = false
    this.cookie = null
    this.setAuthCookie(null)
    this.displayName = null
    this.accountId = null
    this.pendingTwoFactorMethod = null
    this.live?.onIdentity?.(null)
    this.bumpSessionGeneration(restartPipeline && !wasPersistencePending)
  }

  /** Automatic auth invalidation must clear memory even when safeStorage is
   * unavailable; persisted deletion remains best-effort on this non-interactive path. */
  private invalidateSession(): void {
    // The invalidated cookie belongs to an automatic/background operation.
    // Do not cancel a newer interactive login that has not installed its
    // replacement cookie yet; explicit clearSession remains the cancellation
    // boundary for active and queued auth operations.
    this.clearSessionState(true, false)
    // VRChat ended it, not the user: the app says so until a sign-in or sign-out.
    this.sessionEndedByPlatform = true
    try {
      this.credentials.delete()
    } catch {
      /* best-effort — the in-memory session is already cleared for this run */
    }
  }

  private cookieHeader(): Record<string, string> {
    return this.cookie ? { Cookie: this.cookie } : {}
  }

  /** Authenticated consumers require both owner validation and settled persistence. */
  private isSessionConsumerReady(): boolean {
    return this.sessionPersistenceEstablished && !this.authPersistencePending
  }

  /** Authenticated REST calls must never use an unowned or tentative cookie. */
  private assertDurableSession(): void {
    if (!this.isSessionConsumerReady()) {
      throw new AuthSessionPendingError()
    }
  }

  private persist(): boolean {
    if (!this.cookie) return false
    try {
      this.credentials.save(this.cookie, this.accountId)
      this.sessionPersistenceEstablished = true
      return true
    } catch {
      return false
    }
  }

  /** A successful login must survive restart; discard an unpersisted session. */
  private persistenceFailure(): LoginResult {
    this.clearSessionAfterTerminalAuthFailure()
    this.live?.log?.('warn', 'vrc adapter: credential persistence failed')
    return {
      ok: false,
      needs2fa: false,
      error: CREDENTIAL_PERSISTENCE_FAILED,
      sessionCleared: true
    }
  }

  /** A verified 2FA response without a validated owner cannot become a session. */
  private identityUnavailableFailure(): LoginResult {
    this.clearSessionAfterTerminalAuthFailure()
    this.live?.log?.('warn', 'vrc adapter: authenticated identity unavailable')
    return {
      ok: false,
      needs2fa: false,
      error: AUTH_IDENTITY_UNAVAILABLE,
      sessionCleared: true
    }
  }

  /** Clear memory and best-effort remove any pre-existing stored credential. */
  private clearSessionAfterTerminalAuthFailure(): void {
    this.clearSessionState(false, false)
    try {
      this.credentials.delete()
    } catch {
      /* best-effort cleanup after a terminal authentication failure */
    }
  }

  private abandonTentativeSession(error: string): LoginResult {
    // A replacement auth cookie was already installed. If its body is malformed,
    // leaving an older persisted credential behind would resurrect that account
    // after restart despite this login having failed closed in memory.
    this.clearSessionAfterTerminalAuthFailure()
    return { ok: false, needs2fa: false, error, sessionCleared: true }
  }

  private async refreshDisplayName(
    priority: 'default' | 'interactive' = 'default',
    operationId?: number
  ): Promise<void> {
    const generation = this.sessionGeneration
    try {
      const response = await this.rawRequest(
        `${VRC_API_BASE}/auth/user`,
        () => ({
          method: 'GET',
          headers: { ...this.cookieHeader(), 'User-Agent': VRC_USER_AGENT }
        }),
        {
          priority,
          lease:
            operationId === undefined
              ? this.captureSessionLease()
              : this.authRequestLease(operationId)
        }
      )
      if (operationId !== undefined && !this.isAuthOperationCurrent(operationId)) return
      if (!response.ok) return
      const body: unknown = await response.json()
      if (operationId !== undefined && !this.isAuthOperationCurrent(operationId)) return
      const parsed = currentUserSchema.safeParse(body)
      if (parsed.success && generation === this.sessionGeneration) {
        this.displayName = parsed.data.displayName
        this.accountId = parsed.data.id
        this.noteOwnStatus(parsed.data.status)
      }
    } catch {
      /* non-fatal */
    }
  }

  /** A known status word from a reply VRX already read. Unknown words change nothing. */
  private noteOwnStatus(status: unknown, asOf?: number): void {
    const parsed = vrcOwnStatus(status)
    if (parsed !== null) this.live?.onOwnStatus?.(parsed, asOf)
  }

  private status(state: AuthStatus['state'], twoFactorMethod?: TwoFactorMethod): AuthStatus {
    return {
      platform: 'vrchat',
      state,
      accountId: state === 'authenticated' ? this.accountId : null,
      displayName: state === 'authenticated' ? this.displayName : null,
      ...(twoFactorMethod !== undefined ? { twoFactorMethod } : {}),
      ...(state === 'unauthenticated' && this.sessionEndedByPlatform
        ? { endedByPlatform: true as const }
        : {})
    }
  }
}
