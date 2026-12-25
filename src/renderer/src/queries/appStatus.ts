/**
 * Main's own connection health for the top bar's status dot. It is local IPC
 * that never reaches either platform, so a short poll is safe; a hidden window
 * (closed to the tray) skips it and reads again as soon as it shows. Every
 * socket change also arrives as a push, which `useLiveFriendEvents` (mounted by
 * `App`) writes here at once with `setConnectionHealth`, so the dot follows it
 * instead of waiting up to one poll.
 */
import { type QueryClient, useQuery } from '@tanstack/react-query'
import type { ConnectionHealth, Platform } from '@shared/types'

const APP_STATUS_POLL_MS = 7_500

export const appStatusQueryKey = ['app-status'] as const

export type ConnectionHealthByPlatform = Readonly<Record<Platform, ConnectionHealth>>

/**
 * What the dot shows before main's first answer. Nothing is known to be down
 * yet, so it reads as connecting, not as a failure.
 */
const NOT_ASKED_YET: ConnectionHealthByPlatform = {
  vrchat: 'reconnecting',
  chilloutvr: 'reconnecting'
}

/** Each platform's socket health, as main last reported it. */
export function useConnectionHealth(): ConnectionHealthByPlatform {
  const { data } = useQuery({
    queryKey: appStatusQueryKey,
    queryFn: async () => (await window.vrx.getAppStatus()).ws,
    refetchInterval: APP_STATUS_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
    // Local IPC: never pause while the browser reports offline.
    networkMode: 'always'
  })
  return data ?? NOT_ASKED_YET
}

/** A pushed socket change; keeps the same object when nothing changed. */
export function setConnectionHealth(
  queryClient: QueryClient,
  platform: Platform,
  health: ConnectionHealth
): void {
  queryClient.setQueryData<ConnectionHealthByPlatform>(
    appStatusQueryKey,
    (current = NOT_ASKED_YET) =>
      current[platform] === health ? current : { ...current, [platform]: health }
  )
}
