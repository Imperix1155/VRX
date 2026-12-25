import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { SetHomeWorldFailure } from '@shared/homeWorld'
import type { Platform } from '@shared/types'
import { useSignedInAccount } from './auth'
import { failureOf } from './queryClient'

export interface HomeWorldState {
  accountId: string | null
  /** The world VRX made home in this session, or null. */
  homeId: string | null
  saving: boolean
  saved: boolean
  /** Why the last press was refused, until `forget`. */
  failure: SetHomeWorldFailure | null
  /** One press, one write; never retried. `worldRef` is main's Explore reference. */
  press: (worldRef: string, onSettled: () => void) => void
  forget: () => void
}

/**
 * The home world of the signed-in account on one platform. Nothing reads it
 * from the platform: VRX only remembers a change it made, for the session, so
 * a world sheet can say "Your home world" instead of offering it again.
 */
export function useHomeWorld(platform: Platform): HomeWorldState {
  const client = useQueryClient()
  const accountId = useSignedInAccount(platform)
  // With the account in the key, neither a home world nor the answer to a
  // press ever shows under another account.
  const queryKey = ['home-world', platform, accountId] as const
  const { data } = useQuery<string>({ queryKey, queryFn: skipToken, gcTime: Infinity })
  const change = useMutation({
    mutationKey: queryKey,
    mutationFn: async (worldRef: string) => {
      const result = await window.vrx.setHomeWorld({ platform, worldRef })
      if (result.ok) client.setQueryData(queryKey, result.worldId)
      return result
    },
    networkMode: 'always'
  })
  return {
    accountId,
    homeId: data ?? null,
    saving: change.isPending,
    saved: change.data?.ok === true,
    failure: failureOf(change.data, change.error),
    press: (worldRef, onSettled) => {
      // Asked of the cache, which already knows of a press made a moment ago.
      if (client.isMutating({ mutationKey: queryKey }) === 0) {
        change.mutate(worldRef, { onSettled })
      }
    },
    forget: change.reset
  }
}
