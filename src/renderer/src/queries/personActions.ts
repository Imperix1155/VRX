/**
 * What the user does about one person: answers their friend request, sends them
 * one, unfriends, blocks or unblocks them. One press is one call to main, which
 * decides what goes out. Nothing here sends anything again by itself.
 */
import { useMutation } from '@tanstack/react-query'
import type { BlockedResult } from '@shared/community'
import type { PersonAction, PersonActionFailure } from '@shared/personActions'
import type { Platform } from '@shared/types'
import { useSignedInAccount } from './auth'
import { communityQueryKey } from './community'
import { failureOf } from './queryClient'

export interface PersonActionState {
  /** What is on its way: one thing at a time. */
  sending: PersonAction | null
  /** What the last press did, until the next one. */
  done: PersonAction | null
  /** Why the last press changed nothing, until the next one. */
  failure: PersonActionFailure | 'failed' | null
  /** `then` runs once it is done, if whoever pressed is still on screen. */
  send: (action: PersonAction, then?: () => void) => void
}

export function usePersonAction(platform: Platform, userId: string): PersonActionState {
  const accountId = useSignedInAccount(platform)
  const write = useMutation({
    // The account is in the key: what one did never shows under another.
    mutationKey: ['person-action', platform, accountId, userId],
    mutationFn: async (action: PersonAction, { client }) => {
      const result = await window.vrx.personAction({ platform, userId, action })
      if (result.ok && (action === 'block' || action === 'unblock')) {
        const queryKey = communityQueryKey('blocked', platform, accountId, userId)
        // An answer still on its way was read before this change.
        await client.cancelQueries({ queryKey, exact: true })
        client.setQueryData<BlockedResult>(queryKey, { ok: true, blocked: action === 'block' })
      }
      return result
    }
  })
  return {
    sending: write.isPending ? write.variables : null,
    done: write.data?.ok ? write.variables : null,
    failure: failureOf(write.data, write.error),
    send: (action, then) => {
      if (write.isPending) return
      write.mutate(action, {
        onSuccess: ({ ok }) => {
          if (ok) then?.()
        }
      })
    }
  }
}
