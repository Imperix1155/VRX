/**
 * CVR instance-details resolver (VRX-59).
 *
 * `GET /instances/{id}` carries what the WS `ONLINE_FRIENDS` event lacks: a
 * `world: { id, name, imageUrl }` object SEPARATE from the creator-set instance
 * label (`name`, e.g. "Bono's Movie Night (#teehee)"), plus the player count.
 * Resolved data lets the dashboard group CVR hot cards by the TRUE world id
 * (the WS gives none, so worldId currently falls back to the instance id) and
 * show the clean `world.name` with no display-side suffix stripping.
 *
 * Shape confirmed against CVRX's source and the owner's prior app (2026-07-10);
 * defensive parsing per docs/api-volatility.md — only `id` is critical, every
 * enrichment field degrades to null rather than failing the resolve.
 *
 * Pure + dependency-injected (no electron imports): the injected fetcher is
 * `CvrApiClient.get` in production, which already carries auth headers, the
 * BaseAdapter rate limiter, and typed errors — so this module adds caching and
 * failure semantics only.
 */

import { z } from 'zod'
import { INSTANCE_CACHE_TTL_MS } from '@shared/constants'
import { MetadataResolver, type MetadataResolverOptions } from '../MetadataResolver'
import { extractCvrPlatformUserId } from './cvrPlatformUserId'
import type { CvrFetcher } from './fetchCvrFriends'

// ─── Raw API shape (defensive) ────────────────────────────────────────────────

const rawCvrInstanceDetailSchema = z
  .object({
    id: z.string(),
    world: z
      .object({
        id: z.string(),
        name: z.string().nullable().catch(null).optional(),
        imageUrl: z.string().nullable().catch(null).optional()
      })
      .passthrough()
      .nullable()
      .catch(null)
      .optional(),
    group: z
      .object({
        id: z.string(),
        name: z.string(),
        image: z.string().nullable().catch(null).optional()
      })
      .nullable()
      .catch(null)
      .optional(),
    currentPlayerCount: z.number().int().nonnegative().nullable().catch(null).optional(),
    /** Who is in the instance. Enrichment: anything unexpected reads as "not told". */
    members: z.array(z.unknown()).nullable().catch(null).optional()
  })
  /**
   * Passthrough keeps unknown keys on the parsed value so future enrichment
   * fields remain observable without schema drift blocking a resolve.
   * Normalization reads only the named fields.
   */
  .passthrough()

const rawMemberSchema = z.object({ id: z.string(), name: z.string() }).passthrough()
/** Most members kept from one read. */
const MAX_MEMBERS = 200

/** Each member is read on its own: one odd entry is skipped, not the list. */
function parseMembers(raw: unknown[] | null | undefined): ResolvedCvrInstance['members'] {
  if (raw == null) return null
  const members: NonNullable<ResolvedCvrInstance['members']> = []
  for (const item of raw.slice(0, MAX_MEMBERS)) {
    const parsed = rawMemberSchema.safeParse(item)
    if (!parsed.success) continue
    const id = extractCvrPlatformUserId(parsed.data.id)
    const displayName = parsed.data.name.trim()
    if (!id.ok || displayName === '') continue
    members.push({ platformUserId: id.platformUserId, displayName })
  }
  return members
}

// ─── Result type ──────────────────────────────────────────────────────────────

export interface ResolvedCvrInstance {
  instanceId: string
  /** TRUE world id — the dashboard's cross-instance grouping key. */
  worldId: string | null
  /** Clean world name (no instance suffix) — display uses this verbatim. */
  worldName: string | null
  worldImageUrl: string | null
  /** Hosting group id, when the API supplied a usable group object. */
  groupId: string | null
  /** Hosting group display name (trimmed, non-empty). */
  groupName: string | null
  /** Hosting group image/icon URL. */
  groupImageUrl: string | null
  playerCount: number | null
  /** Who was in the instance when it was read, or null when the API did not say. */
  members: Array<{ platformUserId: string; displayName: string }> | null
}

/** `members` and `playerCount` go stale fast, so this cache is short. */
export function createCvrInstanceResolver(
  options: Omit<MetadataResolverOptions<ResolvedCvrInstance>, 'fetch' | 'ttlMs'> & {
    fetcher: CvrFetcher
    ttlMs?: number
  }
): MetadataResolver<ResolvedCvrInstance> {
  const { fetcher, ...cache } = options
  return new MetadataResolver<ResolvedCvrInstance>({
    ttlMs: INSTANCE_CACHE_TTL_MS,
    ...cache,
    // A 403 is usually a denial of this one instance (private or friends-only),
    // but CvrAdapter still confirms the session once when it sees one.
    rethrowForbidden: true,
    fetch: async (instanceId) => {
      // Encode: the id arrives from the WS wire — it must never be able to
      // rewrite the authenticated request path (VRX-51 path-injection class).
      const raw = await fetcher(
        `/instances/${encodeURIComponent(instanceId)}`,
        rawCvrInstanceDetailSchema
      )
      const groupName = raw.group?.name.trim() ?? ''
      const group = groupName === '' ? null : raw.group
      return {
        instanceId,
        worldId: raw.world?.id ?? null,
        worldName: raw.world?.name ?? null,
        worldImageUrl: raw.world?.imageUrl ?? null,
        groupId: group?.id ?? null,
        groupName: group ? groupName : null,
        groupImageUrl: group?.image ?? null,
        playerCount: raw.currentPlayerCount ?? null,
        members: parseMembers(raw.members)
      }
    }
  })
}
