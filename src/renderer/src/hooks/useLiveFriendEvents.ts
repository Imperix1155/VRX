import { useEffect } from 'react'
import { useQueryClient, type Query, type QueryKey } from '@tanstack/react-query'
import type { AuthStatus, Platform } from '@shared/types'
import { setConnectionHealth } from '../queries/appStatus'
import { authStatusQueryKey, isSignedIn } from '../queries/auth'
import { persistQueryCacheNow } from '../queries/cache'
import { askAgainForUnknownPeople } from '../queries/community'
import { applyLiveEvent, friendsQueryKey } from '../queries/friends'
import { askAgain, isRateLimitedError } from '../queries/queryClient'
import { coalesce, delayed } from '../utils/coalesce'

/** The list is read again once "roster changed" events pause this long... */
export const ROSTER_CHANGED_SETTLE_MS = 400
/** ...but no longer than this while they keep coming. */
export const ROSTER_CHANGED_MAX_WAIT_MS = 3_000
/**
 * A friends read refused for a slow-down (the platform's cooldown or the local
 * read limit) is read once more this long after. Main answers instantly during
 * a cooldown, so this sends nothing to the platform until the cooldown is over.
 */
export const ROSTER_SLOW_DOWN_RETRY_MS = 30_000
/** Each refusal in a row doubles the wait, up to this, until a read lands. */
export const ROSTER_SLOW_DOWN_RETRY_MAX_MS = 600_000

/** The wait before re-reading after `refusals` slow-downs in a row (0 = the first). */
export function rosterSlowDownRetryMs(refusals: number): number {
  return Math.min(
    ROSTER_SLOW_DOWN_RETRY_MS * 2 ** Math.min(refusals, 16),
    ROSTER_SLOW_DOWN_RETRY_MAX_MS
  )
}

/** All the window keeps under a platform's name is an account's, but for the
 *  sign-in itself. Explore's worlds go in its coordinator. */
const isAccountData =
  (platform: Platform) =>
  ({ queryKey: [name, of] }: Query): boolean =>
    of === platform && name !== 'auth-status' && name !== 'explore'

/**
 * Keeps what the window shows of the friends and their accounts in step with
 * main: puts live events on the friends lists, has a list read again when it may
 * have changed unseen, and forgets an account's data when it goes. Mount once
 * (App.tsx).
 */
export function useLiveFriendEvents(): void {
  useLiveEventsOf('vrchat')
  useLiveEventsOf('chilloutvr')
}

function useLiveEventsOf(platform: Platform): void {
  const client = useQueryClient()

  useEffect(() => {
    const friendsKey = friendsQueryKey(platform)
    const isTheirs = isAccountData(platform)
    const readFriends = (): void => void askAgain(client, friendsKey)

    // A burst of "roster changed" events (one per wire frame) is one read.
    const afterBurst = coalesce(readFriends, ROSTER_CHANGED_SETTLE_MS, ROSTER_CHANGED_MAX_WAIT_MS)

    // Without this, a slow-down at startup left ChilloutVR's list unloaded until
    // the user pressed Retry. The wait doubles while the platform keeps
    // refusing, so a long slow-down is asked about less and less often.
    const afterSlowDown = delayed(readFriends)
    let refusals = 0
    const onRefused = (): void => {
      // One read waits at a time; a refusal while it waits changes nothing.
      if (afterSlowDown.schedule(rosterSlowDownRetryMs(refusals))) refusals += 1
    }
    /** Nothing waits any more, and the count starts over. */
    const endSlowDown = (): void => {
      afterSlowDown.cancel()
      refusals = 0
    }

    /** Whether it is all to be read anew once somebody is signed in. */
    let isForgotten = false
    /** Their session ended, or nobody is signed in: what was read for them goes,
     *  on screen and on disk, and nothing on its way brings it back. */
    const forgetAccount = (): void => {
      isForgotten = true
      afterBurst.cancel()
      endSlowDown()
      for (const query of client.getQueryCache().findAll({ predicate: isTheirs })) query.reset()
      persistQueryCacheNow(client)
    }

    const onAuthStatus = ({ state, accountId }: AuthStatus): void => {
      // A list from disk can be there before the sign-in is known.
      if (!isSignedIn(state)) return forgetAccount()
      // A check that failed is no reason to ask for more.
      if (state !== 'authenticated') return
      if (isForgotten) {
        isForgotten = false
        // From the start: what was asked in between was turned away. The pages
        // ask by themselves for an account that was not signed in before.
        void client.resetQueries({
          predicate: (query) => isTheirs(query) && (query.queryKey[2] ?? accountId) === accountId
        })
      } else if (client.getQueryState(friendsKey)?.status === 'error') {
        // It may have failed because the platform could not be reached either.
        readFriends()
      }
    }

    const stopEvents = window.vrx.onFriendEvent((event) => {
      if (event.platform !== platform) return
      switch (event.type) {
        case 'connection':
          // The top bar's dot follows each change at once, not one poll later.
          setConnectionHealth(client, platform, event.health)
          // Nobody told what happened while the connection was away.
          if (event.health === 'live') readFriends()
          break
        case 'roster-changed':
          afterBurst.trigger()
          break
        case 'auth-invalidated':
          forgetAccount()
          void client.invalidateQueries({ queryKey: authStatusQueryKey(platform) })
          break
        default:
          applyLiveEvent(client, event)
      }
    })

    // The sign-in that made the account go, or the check that found it gone,
    // answers with the new status by itself.
    const stopBoundary = window.vrx.onIdentityBoundary((gone) => {
      if (gone.platform === platform) forgetAccount()
    })

    const stopWatching = client.getQueryCache().subscribe((notice) => {
      if (notice.type !== 'updated') return
      const { action, query } = notice
      const [name, of] = query.queryKey as QueryKey
      if (of !== platform) return
      if (name === 'auth-status' && action.type === 'success') {
        onAuthStatus(action.data as AuthStatus)
      } else if (name === 'friends' && action.type === 'error') {
        if (isRateLimitedError(action.error)) onRefused()
      } else if (name === 'friends' && action.type === 'success' && !action.manual) {
        // A list that was read, not one a live event changed.
        endSlowDown()
        askAgainForUnknownPeople(client, platform)
      }
    })

    return () => {
      stopEvents()
      stopBoundary()
      stopWatching()
      afterBurst.cancel()
      afterSlowDown.cancel()
    }
  }, [client, platform])
}
