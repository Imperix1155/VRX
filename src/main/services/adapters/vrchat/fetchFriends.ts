/**
 * VRChat friend list fetcher (VRX-43).
 *
 * Paginates GET /auth/user/friends (online + offline passes),
 * fetches /auth/user once for presence bucket arrays, and normalizes
 * each raw friend into the canonical VrcFriend model.
 *
 * Pure, dependency-injected — no electron/node imports, no HTTP knowledge.
 * The injected `fetcher` is VrcApiClient.get, passed from VrcAdapter.
 * Logging is the caller's responsibility; this module never uses console.*
 */

import { z } from 'zod'
import { MAX_FRIENDS } from '@shared/constants'
import type { VrcFriend } from '@shared/types'
import { AuthError, RateLimitError, RequestCancelledError, RequestQueueFullError } from '../errors'
import type { FriendRoster, RosterCompleteness } from '../IPlatformAdapter'
import { parsePresence, toBucketSets } from './parsePresence'
import type { VrcCurrentUserBucketSets } from './parsePresence'
import { parseTrustRank } from './parseTrustRank'
import { parseLocation } from './parseLocation'

const PAGE_SIZE = 100
/**
 * A pass tolerates transient page failures (skip the window, keep going) but
 * gives up after this many CONSECUTIVE failures — the injected fetcher can't be
 * assumed to have a circuit breaker, and hammering a dead API violates the
 * 1 req/sec etiquette this app lives by (2026-07 audit W4).
 */
const MAX_CONSECUTIVE_PAGE_FAILURES = 3

// ─── Injected fetcher type ────────────────────────────────────────────────────

/** Shape of the injected HTTP helper (matches VrcApiClient.get). */
export type VrcFetcher = <T>(path: string, schema: z.ZodType<T>) => Promise<T>

// ─── Zod schemas for raw API shapes ──────────────────────────────────────────

/** Missing buckets are unavailable evidence, not an empty/offline baseline. */
const currentUserBucketsSchema = z.object({
  /** The signed-in account's own status. Drift here must not cost the roster. */
  status: z.string().nullish().catch(null),
  onlineFriends: z.array(z.string()),
  activeFriends: z.array(z.string()),
  offlineFriends: z.array(z.string())
})

/**
 * The same 200 reply getAuthStatus reads when the auth cookie is alive but the
 * twoFactorAuth cookie expired. Listed first so it is recognized rather than
 * read as schema drift (which surfaced as a failed roster with no 2FA prompt).
 */
const currentUserProbeSchema = z.union([
  z.object({ requiresTwoFactorAuth: z.array(z.string()).min(1) }),
  currentUserBucketsSchema
])

/**
 * Raw friend object from the VRChat /auth/user/friends endpoint. EXPORTED for
 * the Pipeline WS client (VRX-146) — friend events carry the same user shape.
 */
export const rawFriendSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  // Current friend/profile responses use iconUrl (VRX-283). These optional
  // image fields must not drop an otherwise usable friend on schema drift.
  iconUrl: z.string().nullable().optional().catch(null),
  currentAvatarImageUrl: z.string().nullable().optional().catch(null),
  // Profile-picture fields (VRX-62): userIcon is the user-set circular profile
  // icon (VRC+); profilePicOverrideThumbnail is the BOUNDED rendition of the
  // user-set profile picture (the raw profilePicOverride can approach 10 MB —
  // over the avatar cache's 3 MiB cap — so the full-size field is deliberately
  // not consumed; Codex review). All are "" when unset (VRChat convention), so
  // the normalizer skips empties.
  userIcon: z.string().nullable().optional(),
  profilePicOverrideThumbnail: z.string().nullable().optional(),
  currentAvatarThumbnailImageUrl: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  statusDescription: z.string().nullable().optional(),
  // Trust rank only; null or drifted tags read as no tags, never a dropped friend.
  tags: z.array(z.string()).catch([])
})

/**
 * Transport-level page schema: only "the body is an array". Element validation
 * happens HERE, per record (see fetchPass) — NOT in the fetcher's request<T>.
 * Before the 2026-07 audit (W4) this was z.array(rawFriendSchema), so one
 * malformed record of 100 failed the whole page in request<T>, which ALSO
 * recorded a circuit-breaker failure — three drifted pages could lock the
 * adapter out entirely. Data drift must never look like transport failure.
 */
const friendPageSchema = z.array(z.unknown())

export type RawFriend = z.infer<typeof rawFriendSchema>

// ─── Normalizer ───────────────────────────────────────────────────────────────

/**
 * EXPORTED for the Pipeline (VRX-146): WS events normalize through the exact
 * same path as REST; the pipeline passes SYNTHETIC buckets because the event
 * TYPE (online/active/offline) is what carries the presence state there.
 */
/** First value that is a non-empty string, else null ("" = unset in VRChat payloads). */
function firstNonEmpty(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value !== '') return value
  }
  return null
}

/** Request a bounded rendition of recognized VRChat file URLs. All other URLs
 * remain subject to AvatarCache's existing host, MIME and body-size checks.
 * `width` is the rendition's width in pixels; the original file can exceed the
 * 3 MiB image limit, the rendition stays well under it. */
export function profileThumbnail(
  value: string | null | undefined,
  width = 256
): string | null | undefined {
  return value?.replace(
    /^https:\/\/api\.vrchat\.cloud\/api\/1\/file\/(file_[a-f0-9-]+)\/(\d+)(?:\/file)?\/?$/,
    `https://api.vrchat.cloud/api/1/image/$1/$2/${width}`
  )
}

export function normalize(raw: RawFriend, buckets: VrcCurrentUserBucketSets): VrcFriend {
  const { state, status, statusDescription } = parsePresence(
    { id: raw.id, status: raw.status, statusDescription: raw.statusDescription },
    buckets
  )

  return {
    platform: 'vrchat',
    platformUserId: raw.id,
    displayName: raw.displayName,
    // Prefer the current icon, retaining the legacy profile-picture order for
    // older payloads. Current friends no longer carry those legacy fields.
    // Prefer the user's explicit profile pictures over the avatar thumbnail —
    // the thumbnail renders as the default gray robot for private/fallback
    // avatars even when the user has a real profile pic set (VRX-62). Residual
    // (accepted): an oversized userIcon (no thumbnail rendition exists) can
    // still exceed the cache's body cap and fall back to initials.
    avatarUrl: firstNonEmpty(
      profileThumbnail(raw.iconUrl),
      raw.userIcon,
      raw.profilePicOverrideThumbnail,
      raw.currentAvatarThumbnailImageUrl,
      profileThumbnail(raw.currentAvatarImageUrl)
    ),
    presence: { state },
    status,
    statusDescription,
    trustRank: parseTrustRank(raw.tags),
    instance: parseLocation(raw.location ?? ''),
    isFavorite: false,
    favoriteGroupIds: [],
    linkedPersonId: null
  }
}

// ─── Result type ──────────────────────────────────────────────────────────────

export interface FetchFriendsResult {
  friends: VrcFriend[]
  /** Whether bucket-derived presence was available and safe to publish. */
  presence: 'complete' | 'degraded'
  /** Partial rosters must never drive absent-means-removed reconciliation. */
  completeness: RosterCompleteness
  /** Number of pages that failed (fetched but errored). Caller may log this. */
  failedPages: number
  /** Number of individual records skipped for failing the friend schema (W4). */
  skippedRecords: number
  rateLimit?: FriendRoster['rateLimit']
}

// ─── Paginator ────────────────────────────────────────────────────────────────

async function fetchPass(
  fetcher: VrcFetcher,
  offline: boolean,
  buckets: VrcCurrentUserBucketSets,
  existing: VrcFriend[],
  counters: { failedPages: number; skippedRecords: number }
): Promise<void> {
  let offset = 0
  let consecutiveFailures = 0

  // Progress invariant: every non-breaking iteration advances `offset` by at
  // least PAGE_SIZE (success or failure), so bounding on offset caps a pass at
  // MAX_FRIENDS/PAGE_SIZE requests even when `existing` never grows — e.g. a
  // misbehaving endpoint returning full pages of schema-drifted records, which
  // would otherwise loop forever: transport succeeds (no failure count, breaker
  // reset) yet every record is skipped (found by the W4 adversarial review).
  while (existing.length < MAX_FRIENDS && offset < MAX_FRIENDS) {
    const path = `/auth/user/friends?offset=${offset}&n=${PAGE_SIZE}&offline=${offline}`
    let page: unknown[]
    try {
      page = await fetcher(path, friendPageSchema)
    } catch (error) {
      // A 401/403 anywhere in the pass (not just the /auth/user probe) means the
      // cookie died mid-fetch — rethrow it so the adapter emits auth-invalidated
      // instead of silently degrading to a partial/empty roster (Codex, VRX-197).
      if (
        error instanceof AuthError ||
        error instanceof RateLimitError ||
        error instanceof RequestCancelledError ||
        error instanceof RequestQueueFullError
      )
        throw error
      // Skip-and-continue (the api-volatility.md promise): count the failure,
      // skip past the failed window, and try the next page — one transient blip
      // must not discard every page behind it. Give up only after
      // MAX_CONSECUTIVE_PAGE_FAILURES in a row (dead API, don't hammer it).
      counters.failedPages++
      if (++consecutiveFailures >= MAX_CONSECUTIVE_PAGE_FAILURES) break
      offset += PAGE_SIZE
      continue
    }
    consecutiveFailures = 0

    // Per-record validation: one drifted/malformed friend is skipped and
    // counted — the other 99 on the page survive (W4; was all-or-nothing).
    for (const raw of page) {
      if (existing.length >= MAX_FRIENDS) break
      const parsed = rawFriendSchema.safeParse(raw)
      if (!parsed.success) {
        counters.skippedRecords++
        continue
      }
      existing.push(normalize(parsed.data, buckets))
    }

    // Fewer than PAGE_SIZE items means this was the last page.
    if (page.length < PAGE_SIZE) break
    offset += page.length
  }
}

// ─── Main export ──────────────────────────────────────────────────────────────

/**
 * Fetch the complete VRChat friend list for the authenticated user.
 *
 * Steps:
 *   1. Reuse caller-validated fresh buckets, or GET /auth/user for them.
 *   2. Paginate online friends (`offline=false`).
 *   3. Paginate offline friends (`offline=true`).
 *
 * Caps at MAX_FRIENDS total. Degrades per-unit, never per-pass (W4): a failed
 * page is counted and skipped (the pass continues, giving up only after
 * MAX_CONSECUTIVE_PAGE_FAILURES in a row); a malformed record is counted and
 * skipped (the rest of its page survives). Returns everything collected plus
 * both counters so the caller can distinguish "no friends" from "drift ate them".
 *
 * @param freshBuckets - Optional one-use evidence; caller owns account/session/freshness validation.
 * @param fetcher - Injected HTTP helper (e.g. `(path, schema) => this.get(path, schema)`).
 * @param onOwnStatus - Told the account's own status word as soon as step 1 reads it.
 */
export async function fetchFriends(
  fetcher: VrcFetcher,
  freshBuckets?: VrcCurrentUserBucketSets,
  onOwnStatus?: (status: unknown) => void
): Promise<FetchFriendsResult> {
  // Step 1: fetch buckets. Presence has no honest fallback: empty synthetic
  // buckets would turn every friend offline, overwriting known live state.
  // EXCEPTION: a 401/403 on this session-probe call means the cookie is dead —
  // rethrow it so the adapter can signal auth-invalidated instead of silently
  // degrading to an empty roster while the session is actually gone (VRX-195).
  let buckets: VrcCurrentUserBucketSets
  try {
    if (freshBuckets) {
      buckets = freshBuckets
    } else {
      const probe = await fetcher('/auth/user', currentUserProbeSchema)
      // A 401-equivalent: VrcAdapter's data-path boundary re-checks auth, and
      // its 2FA-aware status turns this into the code reprompt.
      if ('requiresTwoFactorAuth' in probe) {
        throw new AuthError('Two-factor authentication required', 401)
      }
      buckets = toBucketSets(probe)
      onOwnStatus?.(probe.status)
    }
  } catch (error) {
    if (
      error instanceof AuthError ||
      error instanceof RateLimitError ||
      error instanceof RequestCancelledError ||
      error instanceof RequestQueueFullError
    )
      throw error
    return {
      friends: [],
      presence: 'degraded',
      completeness: 'partial',
      failedPages: 0,
      skippedRecords: 0
    }
  }

  const friends: VrcFriend[] = []
  const counters = { failedPages: 0, skippedRecords: 0 }

  let rateLimit: FriendRoster['rateLimit']
  try {
    await fetchPass(fetcher, false, buckets, friends, counters)
    await fetchPass(fetcher, true, buckets, friends, counters)
  } catch (error) {
    if (!(error instanceof RateLimitError) || friends.length === 0) throw error
    counters.failedPages++
    rateLimit = { retryAfterMs: error.retryAfterMs }
  }

  // The two passes are offset-paginated seconds apart, so a friend who changes
  // state between them can be listed twice and pages can shift. Keep one row
  // per friend (the later read), and treat a duplicate as evidence the pages
  // moved: the roster may also have skipped someone, so it cannot drive removal.
  const byId = new Map<string, VrcFriend>()
  for (const friend of friends) byId.set(friend.platformUserId, friend)
  const shifted = byId.size !== friends.length
  const completeness: RosterCompleteness =
    !shifted &&
    counters.failedPages === 0 &&
    counters.skippedRecords === 0 &&
    friends.length < MAX_FRIENDS
      ? 'complete'
      : 'partial'
  return {
    friends: shifted ? [...byId.values()] : friends,
    presence: 'complete',
    completeness,
    failedPages: counters.failedPages,
    skippedRecords: counters.skippedRecords,
    ...(rateLimit ? { rateLimit } : {})
  }
}
