import type { AccountRevision, AccountSaveResult, Platform } from '@shared/types'
import type { AccountSession } from './accountSession'
import type { SocialData, SocialNamespace, SocialStore } from './socialStore'

export type FriendAlertKind = 'online' | 'in-game' | 'offline'

/** One alert type, or the Do not disturb bypass, turned on or off. */
export type FriendAlertChange =
  { kind: 'type'; type: FriendAlertKind; enabled: boolean } | { kind: 'bypass'; enabled: boolean }

/**
 * Per-account friend alert choices, kept only in `social.json`. Picks are
 * `socialPrefs.followedFriendIds`. Types a friend turned off are
 * `perFriendOptOuts` (a missing friend still has every type on, which is how
 * alerts worked before the toggles). Friends who bypass Do not disturb are
 * `doNotDisturbBypass`. Nothing is sent to a platform.
 */
export class FriendAlertPicks {
  constructor(
    private readonly accountSession: AccountSession,
    private readonly socialStore: SocialStore
  ) {}

  /** The current account's picks, opt-outs and bypasses, or empty while signed out. */
  list(platform: Platform): {
    friendIds: string[]
    bypassFriendIds: string[]
    optOuts: SocialData<'perFriendOptOuts'>
    revision?: AccountRevision
  } {
    const revision = this.accountSession.resolve(platform) ?? undefined
    return {
      friendIds: this.saved(platform, 'socialPrefs').followedFriendIds ?? [],
      bypassFriendIds: Object.keys(this.saved(platform, 'doNotDisturbBypass')),
      optOuts: this.saved(platform, 'perFriendOptOuts'),
      ...(revision && { revision })
    }
  }

  /** Whether the current account picked this friend. Signed out is never picked. */
  isPicked(platform: Platform, friendId: string): boolean {
    const { followedFriendIds = [] } = this.savedOrNone(platform, 'socialPrefs')
    return followedFriendIds.includes(friendId)
  }

  /**
   * Whether this friend's own switch for the type is on. Missing data is on,
   * so an older file alerts exactly as it did. Signed out is on: nothing here
   * invents a mute, and alerts are not sent without an account anyway.
   */
  isTypeEnabled(platform: Platform, friendId: string, type: FriendAlertKind): boolean {
    const optOuts = this.savedOrNone(platform, 'perFriendOptOuts')
    return !Object.hasOwn(optOuts, friendId) || !optOuts[friendId]!.includes(type)
  }

  /** Whether this friend's alerts still go out during Do not disturb. Default off. */
  bypassesDoNotDisturb(platform: Platform, friendId: string): boolean {
    return Object.hasOwn(this.savedOrNone(platform, 'doNotDisturbBypass'), friendId)
  }

  /** Pick or unpick one or more friends in one write. */
  set(
    platform: Platform,
    friendIds: readonly string[],
    picked: boolean,
    revision: AccountRevision | undefined
  ): AccountSaveResult {
    return this.socialStore.update(platform, revision, 'socialPrefs', (saved) => {
      const ids = new Set(saved.followedFriendIds)
      for (const id of friendIds) {
        if (picked) ids.add(id)
        else ids.delete(id)
      }
      return { followedFriendIds: [...ids] }
    })
  }

  /** Turn one alert type or Do not disturb bypass on or off for these friends. */
  setFriendAlert(
    platform: Platform,
    friendIds: readonly string[],
    change: FriendAlertChange,
    revision: AccountRevision | undefined
  ): AccountSaveResult {
    if (change.kind === 'bypass') {
      return this.socialStore.update(platform, revision, 'doNotDisturbBypass', (saved) => {
        const next = { ...saved }
        for (const id of friendIds) {
          if (change.enabled) next[id] = true
          else delete next[id]
        }
        return next
      })
    }
    return this.socialStore.update(platform, revision, 'perFriendOptOuts', (saved) => {
      const next = { ...saved }
      for (const id of friendIds) {
        const off = (next[id] ?? []).filter((type) => type !== change.type)
        if (!change.enabled) off.push(change.type)
        if (off.length > 0) next[id] = off
        else delete next[id]
      }
      return next
    })
  }

  /** Nothing while signed out. Throws while the file can't be read. */
  private saved<N extends SocialNamespace>(
    platform: Platform,
    namespace: N
  ): Readonly<SocialData<N>> {
    const account = this.accountSession.resolve(platform)
    if (account === null) return {} as SocialData<N>
    return this.socialStore.read(platform, account.platformAccountId, namespace)
  }

  /** For the alerts themselves: a file that can't be read must not stop them. */
  private savedOrNone<N extends SocialNamespace>(
    platform: Platform,
    namespace: N
  ): Readonly<SocialData<N>> {
    try {
      return this.saved(platform, namespace)
    } catch {
      return {} as SocialData<N>
    }
  }
}
