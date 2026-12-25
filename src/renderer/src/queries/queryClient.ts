import { QueryClient, type QueryKey } from '@tanstack/react-query'
import { FriendEventReplayOverflowError } from './friendEventReplay'

/** Main refused a call because there were too many in its window. */
export function isRateLimitedError(error: unknown): boolean {
  return error instanceof Error && error.message === 'rate_limited'
}

/**
 * The window's query client. These defaults hold for every read and write; a
 * query names only what differs.
 *
 * All of them go to VRX's own main process, so they run whatever the browser
 * thinks of the network: main decides what reaches a platform. Nothing is read
 * again by itself (docs/api-policy.md): main says when something changed. A
 * failed read says so, next to the last good answer.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: 'always',
      staleTime: Infinity,
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false
    },
    mutations: { networkMode: 'always' }
  }
})

// A failed friends list is tried once more: it is the heaviest read VRX makes
// (every VRChat page), and three failures in a row would pause the whole
// platform for a minute. A refusal by VRX itself (too many calls, an
// overflowing live journal) would only be repeated.
queryClient.setQueryDefaults(['friends'], {
  retry: (failures, error) =>
    failures < 1 && !isRateLimitedError(error) && !(error instanceof FriendEventReplayOverflowError)
})

/** Main said this changed. An answer still on its way may be from before that,
 *  so it is dropped and asked for again. */
export async function askAgain(client: QueryClient, queryKey: QueryKey): Promise<void> {
  await client.cancelQueries({ queryKey })
  await client.invalidateQueries({ queryKey })
}

/** Why a call did not work out: main's own reason, or that the call to main
 *  itself failed. Null when it worked, or has not answered yet. */
export function failureOf<Reason extends string>(
  answer: { ok: true } | { ok: false; reason: Reason } | undefined,
  error: Error | null
): Reason | 'rate-limited' | 'failed' | null {
  if (error !== null) return isRateLimitedError(error) ? 'rate-limited' : 'failed'
  return answer?.ok === false ? answer.reason : null
}
