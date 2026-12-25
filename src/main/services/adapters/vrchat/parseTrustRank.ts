import type { TrustRank } from '@shared/types'

/** VRChat's trust tags, highest rank first. Its tag names sit one step below the rank shown. */
const RANKS: ReadonlyArray<readonly [tag: string, rank: TrustRank]> = [
  // A separate flag that beats every rank: a confirmed or a probable troll.
  ['system_troll', 'nuisance'],
  ['system_probable_troll', 'nuisance'],
  ['system_trust_veteran', 'trusted'],
  ['system_trust_trusted', 'known'],
  ['system_trust_known', 'user'],
  ['system_trust_basic', 'new']
]

/** The highest rank among a user's tags. Without one of these, a visitor. */
export function parseTrustRank(tags: readonly string[]): TrustRank {
  return RANKS.find(([tag]) => tags.includes(tag))?.[1] ?? 'visitor'
}
