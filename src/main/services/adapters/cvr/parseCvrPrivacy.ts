/**
 * CVR instance privacy → platform-true InstanceType + openness (VRX-147).
 *
 * Pure parser (directory contract: no electron/node imports, never throws).
 * The wire values come from CVR's `instanceSettingPrivacy` / WS instance
 * `privacy` field. The socket sends the integer InstancePrivacy enum; REST
 * sends the matching PascalCase name.
 *
 * Unknown values degrade to the MOST RESTRICTIVE friend-ladder type
 * (`owner-must-invite`) — the api-volatility convention for access types:
 * unknown-open would invite join attempts that can't succeed; unknown-locked
 * merely understates access.
 */
import type { InstanceType, OpennessTier } from '@shared/types'

export interface CvrInstanceAccess {
  type: InstanceType
  openness: OpennessTier
  /** Present only when the raw privacy value was not recognized. */
  opennessUnknown?: boolean
  /** Group-family types get the §6 Group chip modifier. */
  isGroup: boolean
}

const PUBLIC: CvrInstanceAccess = { type: 'public', openness: 'public', isGroup: false }
const FRIENDS_OF_FRIENDS: CvrInstanceAccess = {
  type: 'friends-of-friends',
  openness: 'friends-plus',
  isGroup: false
}
const FRIENDS: CvrInstanceAccess = { type: 'friends', openness: 'friends', isGroup: false }
const MEMBERS_ONLY: CvrInstanceAccess = { type: 'members-only', openness: 'invite', isGroup: true }
const EVERYONE_CAN_INVITE: CvrInstanceAccess = {
  type: 'everyone-can-invite',
  openness: 'invite-plus',
  isGroup: false
}
const OWNER_MUST_INVITE: CvrInstanceAccess = {
  type: 'owner-must-invite',
  openness: 'invite',
  isGroup: false
}
const FRIENDS_OF_MEMBERS: CvrInstanceAccess = {
  type: 'friends-of-members',
  openness: 'friends-plus',
  isGroup: true
}
const GROUP_PUBLIC: CvrInstanceAccess = {
  type: 'group-public',
  openness: 'public',
  isGroup: true
}

/**
 * Wire name → platform-true type. Keys are lowercase with punctuation stripped
 * so `FriendsOfFriends`, `friends_of_friends` and `Friends of Friends` agree.
 * Group / GroupsOnly, GroupPlus / GroupsPlus and GroupPublic / GroupsPublic
 * are the names ChilloutVR and CVRX actually send.
 *
 * The shared `openness` ladder has NO group tiers — group-family types
 * normalize into the friend ladder (same convention as VRChat's `opennessFor`:
 * `group` → 'invite') with `isGroup` as the §6 chip modifier; the UI's pill
 * COLOR map reads the platform-true `type`, not `openness`.
 */
const PRIVACY_MAP: Record<string, CvrInstanceAccess> = {
  public: PUBLIC,
  friendsoffriends: FRIENDS_OF_FRIENDS,
  friends: FRIENDS,
  group: MEMBERS_ONLY,
  groupsonly: MEMBERS_ONLY,
  everyonecaninvite: EVERYONE_CAN_INVITE,
  ownermustinvite: OWNER_MUST_INVITE,
  groupplus: FRIENDS_OF_MEMBERS,
  groupsplus: FRIENDS_OF_MEMBERS,
  grouppublic: GROUP_PUBLIC,
  groupspublic: GROUP_PUBLIC
}

const UNKNOWN_ACCESS: CvrInstanceAccess = {
  type: 'owner-must-invite',
  openness: 'invite',
  opennessUnknown: true,
  isGroup: false
}

/**
 * ChilloutVR `InstancePrivacy` (CVRX `PrivacyLevel`):
 * 0 Public, 1 FriendsOfFriends, 2 Friends, 3 Group, 4 EveryoneCanInvite,
 * 5 OwnerMustInvite, 6 GroupsPlus, 7 GroupPublic.
 * Each number points at the same object as its string form so the two maps
 * cannot drift.
 */
const PRIVACY_MAP_NUMERIC: Record<number, CvrInstanceAccess> = {
  0: PRIVACY_MAP['public']!,
  1: PRIVACY_MAP['friendsoffriends']!,
  2: PRIVACY_MAP['friends']!,
  3: PRIVACY_MAP['group']!,
  4: PRIVACY_MAP['everyonecaninvite']!,
  5: PRIVACY_MAP['ownermustinvite']!,
  6: PRIVACY_MAP['groupsplus']!,
  7: PRIVACY_MAP['grouppublic']!
}

export function parseCvrPrivacy(privacy: string | number | null | undefined): CvrInstanceAccess {
  if (privacy == null) return UNKNOWN_ACCESS
  if (typeof privacy === 'number') return PRIVACY_MAP_NUMERIC[privacy] ?? UNKNOWN_ACCESS
  // Case/punctuation-insensitive: wire captures show PascalCase ("FriendsOfFriends");
  // normalize so casing drift can't silently unknown-ify a verified value.
  // Digits stay significant — a future "Friends2" must NOT alias to 'friends'
  // (that would overstate access; unknowns must degrade restrictive).
  const key = privacy.toLowerCase().replace(/[^a-z0-9]/g, '')
  // Object.hasOwn guards the prototype chain: 'constructor' survives the
  // normalization and would otherwise resolve through Object.prototype to
  // Function Object — a false "recognized" hit, neither degraded nor tagged.
  return Object.hasOwn(PRIVACY_MAP, key) ? PRIVACY_MAP[key]! : UNKNOWN_ACCESS
}
