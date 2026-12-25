/**
 * The inbox (owner, 2026-10-27): invites, invite requests and friend
 * requests the sockets delivered while VRX was open. Main owns the rows; the
 * renderer reads them after each `inbox-changed` push and hides rows in VRX
 * here; answering a friend request is `friendActions.ts`. Never persisted
 * (only the friends namespace is).
 */
import { useEffect } from 'react'
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { InboxSnapshot } from '@shared/inbox'
import type { Platform } from '@shared/types'

export const inboxKey = ['inbox'] as const

export function useInbox(): UseQueryResult<InboxSnapshot, Error> {
  return useQuery({
    queryKey: inboxKey,
    queryFn: () => window.vrx.getInbox(),
    staleTime: Infinity,
    retry: false,
    refetchOnReconnect: false,
    // Local IPC: never pause while the browser reports offline.
    networkMode: 'always'
  })
}

/** App-wide: each main push re-reads the inbox. Mounted once by `App`. */
export function useInboxEvents(): void {
  const client = useQueryClient()
  useEffect(
    () =>
      window.vrx.onInboxChanged(() => {
        void client.invalidateQueries({ queryKey: inboxKey })
      }),
    [client]
  )
}

/** Hide one row in VRX. Main pushes the change; a failed call changes nothing. */
export async function dismissInboxItem(platform: Platform, id: string): Promise<boolean> {
  try {
    await window.vrx.dismissInboxItem({ platform, id })
    return true
  } catch {
    return false
  }
}

/** Hide every row for these platforms, in VRX only. */
export async function clearInbox(platforms: Platform[]): Promise<boolean> {
  if (platforms.length === 0) return true
  try {
    await window.vrx.clearInbox({ platforms })
    return true
  } catch {
    return false
  }
}
