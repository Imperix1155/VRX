import type { AlertChoice, AlertPicks, FriendAlertKind } from '@shared/alertPicks'
import type { AccountRef, AccountSaveResult, Platform } from '@shared/types'
import type { AccountSession } from './accountSession'
import { withIds, type SocialData, type SocialNamespace, type SocialStore } from './socialStore'

/**
 * Each account's friend alert choices, kept only in `social.json`: picked
 * friends in `socialPrefs`, kinds turned off in `perFriendOptOuts`, friends who
 * ignore Do not disturb in `doNotDisturbBypass`. Nothing is sent to a platform.
 */
export class FriendAlertPicks {
  constructor(
    private readonly accountSession: AccountSession,
    private readonly socialStore: SocialStore
  ) {}

  /** The account's choices, or null while it is not signed in. */
  list(account: AccountRef): AlertPicks | null {
    const prefs = this.socialStore.read(account, 'socialPrefs')
    const bypass = this.socialStore.read(account, 'doNotDisturbBypass')
    const off = this.socialStore.read(account, 'perFriendOptOuts')
    return (
      prefs &&
      bypass &&
      off && { picked: prefs.followedFriendIds ?? [], bypass: Object.keys(bypass), off }
    )
  }

  /** Turns one choice on or off for these friends, in one write. */
  set(
    account: AccountRef,
    friendIds: readonly string[],
    choice: AlertChoice,
    on: boolean
  ): AccountSaveResult {
    if (choice === 'bypass') {
      return this.socialStore.update(account, 'doNotDisturbBypass', (saved) =>
        withIds(saved, friendIds, on)
      )
    }
    if (choice === 'picked') {
      return this.socialStore.update(account, 'socialPrefs', (saved) => {
        const ids = new Set(saved.followedFriendIds)
        for (const id of friendIds) {
          if (on) ids.add(id)
          else ids.delete(id)
        }
        return { followedFriendIds: [...ids] }
      })
    }
    return this.socialStore.update(account, 'perFriendOptOuts', (saved) => {
      const next = { ...saved }
      for (const id of friendIds) {
        const off = (next[id] ?? []).filter((kind) => kind !== choice)
        if (!on) off.push(choice)
        if (off.length > 0) next[id] = off
        else delete next[id]
      }
      return next
    })
  }

  /** Whether the current account picked this friend. Signed out is never picked. */
  isPicked(platform: Platform, friendId: string): boolean {
    return this.saved(platform, 'socialPrefs').followedFriendIds?.includes(friendId) === true
  }

  /** Whether alerts of this kind are on for this friend. Nothing saved is on. */
  isTypeEnabled(platform: Platform, friendId: string, kind: FriendAlertKind): boolean {
    const off = this.saved(platform, 'perFriendOptOuts')
    return !Object.hasOwn(off, friendId) || !off[friendId]!.includes(kind)
  }

  /** Whether this friend's alerts still go out during Do not disturb. Default off. */
  bypassesDoNotDisturb(platform: Platform, friendId: string): boolean {
    return Object.hasOwn(this.saved(platform, 'doNotDisturbBypass'), friendId)
  }

  /** For the alerts themselves: nothing while signed out, and a file that
   *  can't be read must not stop them. */
  private saved<N extends SocialNamespace>(
    platform: Platform,
    namespace: N
  ): Readonly<SocialData<N>> {
    const nothing = {} as SocialData<N>
    const accountId = this.accountSession.accountId(platform)
    if (accountId === null) return nothing
    try {
      return this.socialStore.read({ platform, accountId }, namespace) ?? nothing
    } catch {
      return nothing
    }
  }
}
