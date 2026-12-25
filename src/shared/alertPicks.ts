/** Which friends alert the signed-in account, and about what. Kept only in VRX. */

/** The alerts about one friend. */
export const FRIEND_ALERT_KINDS = ['online', 'in-game', 'offline'] as const
export type FriendAlertKind = (typeof FRIEND_ALERT_KINDS)[number]

export interface AlertPicks {
  /** Friends picked for alerts. */
  picked: string[]
  /** Friends whose alerts still go out during Do not disturb. */
  bypass: string[]
  /** Kinds turned off for a friend. One who is not named here has every kind on. */
  off: Record<string, FriendAlertKind[]>
}

/** What can be turned on or off for a friend. */
export const ALERT_CHOICES = ['picked', 'bypass', ...FRIEND_ALERT_KINDS] as const
export type AlertChoice = (typeof ALERT_CHOICES)[number]
