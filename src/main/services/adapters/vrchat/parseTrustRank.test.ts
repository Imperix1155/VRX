import { expect, it } from 'vitest'
import { parseTrustRank } from './parseTrustRank'

it.each([
  [['system_trust_basic'], 'new'],
  [['system_trust_known'], 'user'],
  [['system_trust_trusted'], 'known'],
  [['system_trust_veteran'], 'trusted'],
  // The highest one counts, whatever the order.
  [['system_trust_basic', 'system_trust_veteran', 'system_trust_known'], 'trusted'],
  // Trolls keep the ranks they earned before.
  [['system_trust_veteran', 'system_troll'], 'nuisance'],
  [['system_probable_troll', 'system_trust_basic'], 'nuisance'],
  [[], 'visitor'],
  [['language_eng', 'system_trust_legend', 'SYSTEM_TRUST_BASIC', 7], 'visitor'],
  [undefined, null],
  ['system_trust_known', null]
])('%j is %s', (tags, rank) => {
  expect(parseTrustRank(tags)).toBe(rank)
})
