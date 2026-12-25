import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  WORLD_RATING_CACHE_MS,
  type SetWorldRatingFailure,
  type WorldRating,
  type WorldRatingRead
} from '@shared/worldRating'
import { keepShown, type Kept } from '../utils/community'
import { useSignedInAccount } from './auth'
import { failureOf } from './queryClient'

/** How long a rating no open sheet shows stays in memory. */
export const WORLD_RATING_KEEP_MS = 30 * 60 * 1000

export interface WorldRatingState {
  signedIn: boolean
  /** The choice on its way, else the platform's answer. Undefined until known. */
  value: WorldRating | undefined
  reading: boolean
  saving: boolean
  /** Why there is no rating to show, once a read is over. */
  readFailure: SetWorldRatingFailure | null
  /** Why the last press was refused, until `forgetPress`. */
  pressFailure: SetWorldRatingFailure | null
  readAgain: () => void
  /** One press, one write; never retried. */
  press: (value: WorldRating) => void
  forgetPress: () => void
}

/**
 * The signed-in user's own VRChat rating of one world, for its open sheet. One
 * read per opening unless a fresh answer is there. A press shows at once, also
 * on a sheet closed and opened again before the answer.
 */
export function useWorldRating(worldRef: string): WorldRatingState {
  const client = useQueryClient()
  const accountId = useSignedInAccount('vrchat')
  // The account is in the key: neither a rating nor a refused press ever shows
  // under another account.
  const queryKey = ['world-rating', 'vrchat', accountId, worldRef] as const
  const read = useQuery({
    queryKey,
    queryFn: async (): Promise<Kept<WorldRatingRead>> =>
      keepShown(
        client.getQueryData<Kept<WorldRatingRead>>(queryKey),
        await window.vrx.getWorldRating({ platform: 'vrchat', worldRef })
      ),
    enabled: accountId !== null,
    // A read that failed is made again on the next opening.
    staleTime: ({ state: { data } }) =>
      data?.ok && !data.refreshFailed ? WORLD_RATING_CACHE_MS : 0,
    gcTime: WORLD_RATING_KEEP_MS,
    refetchOnReconnect: false,
    retry: false,
    networkMode: 'always'
  })
  const write = useMutation({
    mutationKey: queryKey,
    mutationFn: async (value: WorldRating) => {
      // An answer still on its way was read before this press.
      await client.cancelQueries({ queryKey })
      const result = await window.vrx.setWorldRating({ platform: 'vrchat', worldRef, value })
      if (result.ok) client.setQueryData<Kept<WorldRatingRead>>(queryKey, result)
      return result
    },
    networkMode: 'always'
  })
  const sent = useMutationState({
    filters: { mutationKey: queryKey, exact: true, status: 'pending' },
    select: (mutation) => mutation.state.variables as WorldRating
  })
  const answer = read.data?.ok ? read.data : undefined
  const refusal = failureOf(read.data, read.error)
  return {
    signedIn: accountId !== null,
    value: sent.length > 0 ? sent[0] : answer?.value,
    reading: answer === undefined && read.isFetching,
    saving: sent.length > 0,
    // `stale` (dropped on the way) ends a read like any other failure.
    readFailure:
      answer !== undefined || read.isFetching ? null : refusal === 'stale' ? 'failed' : refusal,
    pressFailure: failureOf(write.data, write.error),
    readAgain: () => void read.refetch(),
    press: (value) => {
      // Asked of the cache, which already knows of a press made a moment ago.
      if (client.isMutating({ mutationKey: queryKey }) === 0) write.mutate(value)
    },
    forgetPress: write.reset
  }
}
