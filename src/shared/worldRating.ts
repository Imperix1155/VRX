/**
 * The signed-in user's own rating of a VRChat world. The platform returns
 * `like`, `dislike` or `null` (not rated). There is no public like count, and
 * a dislike is private to that user, so nothing here ranks worlds.
 *
 * The renderer names the world by the Explore reference main issued.
 *
 * ⚠️ Pure values and types — bundled into the sandboxed renderer.
 */

/** How long a successful read may be reused, in main and in the world sheet. */
export const WORLD_RATING_CACHE_MS = 5 * 60 * 1000

/** Spacing between two rating changes on VRChat. One change runs at a time. */
export const WORLD_RATING_WRITE_SPACING_MS = 1_000

export type WorldRatingValue = 'like' | 'dislike'

/** `null` means the signed-in user has not rated the world. */
export type WorldRating = WorldRatingValue | null

export function isWorldRatingValue(value: unknown): value is WorldRatingValue {
  return value === 'like' || value === 'dislike'
}

export type WorldRatingFailure =
  'not-authenticated' | 'not-vrchat' | 'unknown-world' | 'rate-limited' | 'failed' | 'stale'

export type SetWorldRatingFailure = WorldRatingFailure | 'cooldown'

export type WorldRatingRead =
  { ok: true; value: WorldRating } | { ok: false; reason: WorldRatingFailure }

export type SetWorldRatingResult =
  { ok: true; value: WorldRating } | { ok: false; reason: SetWorldRatingFailure }
