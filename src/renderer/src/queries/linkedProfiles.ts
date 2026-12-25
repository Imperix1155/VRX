import { useEffect } from 'react'
import {
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult
} from '@tanstack/react-query'
import type { LinkChange, LinkedProfile, LinkResult } from '@shared/linkedProfiles'
import { askAgain } from './queryClient'

export const linkedProfilesKey = ['linked-profiles'] as const

/** Everyone the user linked, as far as the accounts signed in now can see them. */
export function useLinkedProfiles(): UseQueryResult<LinkedProfile[], Error> {
  return useQuery({
    queryKey: linkedProfilesKey,
    queryFn: () => window.vrx.getLinkedProfiles()
  })
}

/** Main makes the change and answers with everyone linked after it. */
export async function changeLinkedProfile(
  client: QueryClient,
  change: LinkChange
): Promise<LinkResult> {
  const result = await window.vrx.changeLinkedProfile(change)
  if (result.ok) client.setQueryData(linkedProfilesKey, result.people)
  return result
}

/** Once for the whole window: reads again what main says has changed. */
export function useLinkedProfileEvents(): void {
  const client = useQueryClient()
  useEffect(() => {
    const removers = [
      window.vrx.onLinkedProfilesChanged(() => void askAgain(client, linkedProfilesKey)),
      // Another account sees other people: nobody shows until main answers.
      window.vrx.onIdentityBoundary(() => void client.resetQueries({ queryKey: linkedProfilesKey }))
    ]
    return () => removers.forEach((remove) => remove())
  }, [client])
}
