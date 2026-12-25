/**
 * Turns what friends did (`friendMoves.ts`) into alerts: one for each arrival,
 * and only a few at once. Whether the user wants an alert at all, and whether
 * Do not disturb holds it back, is for the gate behind `notify`
 * (`createShowAlert` in `friendNotifications.ts`).
 */
import type { FriendAlertKind } from '@shared/alertPicks'
import type { BroadcastAdapterEvent } from '@shared/ipc'
import type { FriendMove, FriendNews, NewlyHot } from './friendMoves'

/** An alert about one friend. */
export interface FriendMoveAlert extends Pick<
  FriendMove,
  'platform' | 'platformUserId' | 'displayName'
> {
  type: FriendAlertKind
  worldName: string | null
}

export interface HotInstanceAlert extends NewlyHot {
  type: 'hot-instance'
}

export type FriendAlert = FriendMoveAlert | HotInstanceAlert

export interface FriendAlertsOptions {
  /** Shows an alert, unless something holds it back. Whether it was shown. */
  notify: (alert: FriendAlert) => boolean
  /** Monotonic, so a corrected system clock never stretches the limit. */
  clock: () => number
}

/** At most this many alerts of a kind in the window. */
const ALERT_LIMIT = 3
const ALERT_WINDOW_MS = 10_000

export class FriendAlerts {
  /** When alerts were shown, by platform and kind: a burst on one platform never
   *  silences the other. */
  private readonly shownAt = new Map<string, number[]>()

  constructor(private readonly options: FriendAlertsOptions) {}

  consume(_event: BroadcastAdapterEvent, { moves, hot }: FriendNews): void {
    for (const { kinds, place, ...friend } of moves) {
      const worldName = place?.worldName ?? null
      // Coming online straight into a world is one alert. "Joined" says more, so
      // "came online" is for when "joined" is switched off or at its limit.
      for (const type of kinds.toReversed()) {
        if (this.show({ type, ...friend, worldName })) break
      }
    }
    for (const instance of hot) this.show({ type: 'hot-instance', ...instance })
  }

  /** Whether it was shown. One that was not takes nothing from the limit. */
  private show(alert: FriendAlert): boolean {
    const now = this.options.clock()
    const bucket = `${alert.platform}:${alert.type}`
    const recent = (this.shownAt.get(bucket) ?? []).filter((at) => at > now - ALERT_WINDOW_MS)
    if (recent.length >= ALERT_LIMIT || !this.options.notify(alert)) return false
    this.shownAt.set(bucket, [...recent, now])
    return true
  }
}
