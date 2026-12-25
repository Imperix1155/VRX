/**
 * Pure helpers shared by the Search, Groups, Explore list and profile views.
 */
/** A cached answer; `refreshFailed` marks a loaded one whose later read failed,
 *  `refreshRateLimited` one whose later read the platform answered with a 429. */
export type Kept<T> = T & { readonly refreshFailed?: true; readonly refreshRateLimited?: true }

/**
 * A later read that fails (a Refresh, or a re-read when the page opens again)
 * never replaces what already loaded: the last good answer stays, marked
 * `refreshFailed`, and the page says so in a dim line (DESIGN.md §9.4). A good
 * answer replaces it; a failure with nothing loaded yet stays a failure.
 */
export function keepShown<T extends { ok: boolean }>(
  previous: Kept<T> | undefined,
  next: T
): Kept<T> {
  if (next.ok || previous?.ok !== true) return next
  const rateLimited = 'reason' in next && next.reason === 'rate-limited'
  return { ...previous, refreshFailed: true, refreshRateLimited: rateLimited ? true : undefined }
}

/**
 * Alternate the platforms' lists (first of each, then second of each, …) so
 * one platform's results never bury the other's in a mixed list. Each list
 * keeps its platform's own order (search relevance, newest first).
 */
export function interleave<T>(lists: ReadonlyArray<readonly T[]>): T[] {
  const out: T[] = []
  const longest = Math.max(0, ...lists.map((list) => list.length))
  for (let index = 0; index < longest; index += 1) {
    for (const list of lists) {
      const item = list[index]
      if (item !== undefined) out.push(item)
    }
  }
  return out
}
