import { QueryClient, type QueryKey } from '@tanstack/react-query'
import { FriendEventReplayOverflowError } from './friendEventReplay'

/** Main refused a call because there were too many in its window. */
export function isRateLimitedError(error: unknown): boolean {
  return error instanceof Error && error.message === 'rate_limited'
}

/**
 * Local refusals are deterministic inside their window (an IPC rate limit, a
 * platform cooldown or pause, an overflowing live journal), so they are never
 * retried; any other failure is retried up to `maxRetries` times.
 */
function retryUpTo(maxRetries: number) {
  return (failureCount: number, error: unknown): boolean =>
    isRateLimitedError(error) || error instanceof FriendEventReplayOverflowError
      ? false
      : failureCount < maxRetries
}

/**
 * Shared TanStack Query client (VRX-22).
 *
 * Defaults follow API policy (docs/api-policy.md): the WebSocket is the live
 * path, so REST is initial-load + slow reconcile, never a fast poll, and
 * queries do not refetch on window focus. A failed background refetch keeps the last good data and
 * surfaces `error` separately (stale-while-revalidate; never blank-on-error).
 * Per-query cadence (staleTime/refetchInterval) lives with each query.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
      // Local IPC rate-limit denials are deterministic inside their window;
      // retrying them only consumes more channel budget. An overflowing live
      // journal also needs an explicit retry, not another roster in the burst.
      // Other failures keep
      // the existing three-retry policy and TanStack's exponential backoff.
      retry: retryUpTo(3)
    }
  }
})

// The friends list is the heaviest read VRX makes (every VRChat page), so a
// failed one is tried once more, not three times. Three failures in a row would
// also pause the whole platform for a minute after a single Refresh press.
// The key prefix matches `friendsQueryKey` for both platforms.
queryClient.setQueryDefaults(['friends'], { retry: retryUpTo(1) })

/** Main said this changed. An answer still on its way may be from before that,
 *  so it is dropped and asked for again. */
export async function askAgain(client: QueryClient, queryKey: QueryKey): Promise<void> {
  await client.cancelQueries({ queryKey })
  await client.invalidateQueries({ queryKey })
}

/**
 * A change to something main keeps for the signed-in account. It shows at
 * once; when main refuses it, the data is read again, so it shows what main
 * kept. Resolves to the reason once it does, or to null.
 */
export async function saveShown<Shown, Reason extends string>(
  client: QueryClient,
  queryKey: QueryKey,
  change: (shown: Shown) => Shown,
  save: () => Promise<{ ok: true } | { ok: false; reason: Reason }>
): Promise<Reason | 'invalid' | null> {
  await client.cancelQueries({ queryKey })
  client.setQueryData<Shown>(queryKey, (shown) => (shown === undefined ? shown : change(shown)))
  const reason = await save().then(
    (result) => (result.ok ? null : result.reason),
    () => 'invalid' as const
  )
  if (reason !== null) await client.invalidateQueries({ queryKey })
  return reason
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
