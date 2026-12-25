import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { IpcInvoke } from '@shared/ipc'
import type { AccountRevision, Platform } from '@shared/types'
import { saveNoteToAccount } from './useAccountNote'
import { useAccountEpoch, useNoteEditor, type NoteEditor } from './useNoteEditor'

type NoteData = IpcInvoke['get-friend-note']['res']

/** A note field and the state of the copy behind it. */
export interface NoteField extends NoteEditor {
  loadFailed: boolean
  retryLoad: () => void
}

export interface FriendNote extends NoteField {
  /** VRX's saved copy. */
  saved: string
  /** The account that copy belongs to. Missing until it loads. */
  revision: AccountRevision | undefined
  /** Show a copy main already saved (the account copy the user took). */
  adoptSaved: (note: string) => void
}

/** The signed-in account's private note about one friend. An empty `friendId` is no friend. */
export function useFriendNote(platform: Platform, friendId: string): FriendNote {
  const queryClient = useQueryClient()
  const epoch = useAccountEpoch(platform)
  const queryKey =
    friendId === '' ? ['friend-note-disabled'] : ['friend-note', platform, friendId, epoch]
  const getFriendNote = window.vrx?.getFriendNote
  const setFriendNote = window.vrx?.setFriendNote
  const query = useQuery({
    queryKey,
    queryFn: (): Promise<NoteData> => {
      if (!getFriendNote) throw new Error('unavailable')
      return getFriendNote({ platform, friendId })
    },
    staleTime: Infinity,
    retry: false,
    // Local IPC: never pause while the browser reports offline.
    networkMode: 'always',
    enabled: getFriendNote !== undefined && friendId !== ''
  })
  const revision = query.data?.revision
  const accountId = revision?.platformAccountId
  /** VRX's copy, unless another account's has taken its place. */
  const held = (): NoteData | undefined => {
    const data = queryClient.getQueryData<NoteData>(queryKey)
    return data?.revision?.platformAccountId === accountId ? data : undefined
  }
  const editor = useNoteEditor(
    revision === undefined || !setFriendNote
      ? null
      : {
          key: `${platform}:${epoch}:${accountId}:${friendId}`,
          platform,
          isWritable: true,
          saved: () => held()?.note ?? '',
          save: async (note) => {
            const result = await setFriendNote({ platform, friendId, note, revision })
            if (result.ok) {
              const data = held()
              if (data !== undefined) queryClient.setQueryData(queryKey, { ...data, note })
              saveNoteToAccount({ platform, friendId, revision })
            } else if (result.reason === 'stale') {
              await queryClient.refetchQueries({ queryKey, exact: true })
            }
            return result.ok
          }
        }
  )
  const adoptSaved = useCallback(
    (note: string) => {
      queryClient.setQueryData<NoteData>(
        ['friend-note', platform, friendId, epoch],
        (data) => data && { ...data, note }
      )
    },
    [queryClient, platform, friendId, epoch]
  )
  return {
    ...editor,
    // A signed-out answer has no revision: offer Retry, as for a failed read.
    loadFailed: revision === undefined && (query.isError || query.isSuccess),
    retryLoad: () => void query.refetch(),
    saved: query.data?.note ?? '',
    revision,
    adoptSaved
  }
}
