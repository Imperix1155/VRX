import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Platform } from '@shared/types'
import { useSignedInAccount } from '../queries/auth'
import {
  friendNoteQuery,
  saveNoteToAccount,
  showFriendNote,
  type NoteTarget
} from '../queries/friendNote'
import { useNoteEditor, type NoteEditor } from './useNoteEditor'

/** A note field and the state of the copy behind it. */
export interface NoteField extends NoteEditor {
  loadFailed: boolean
  retryLoad: () => void
}

export interface FriendNote extends NoteField {
  /** VRX's saved copy. */
  saved: string
  /** Whose note it is, or null until it loads. */
  target: NoteTarget | null
}

/** The signed-in account's private note about one friend. An empty `friendId` is no friend. */
export function useFriendNote(platform: Platform, friendId: string): FriendNote {
  const client = useQueryClient()
  const accountId = useSignedInAccount(platform)
  const target = useMemo(
    () => (accountId === null || friendId === '' ? null : { platform, accountId, friendId }),
    [platform, accountId, friendId]
  )
  const options = friendNoteQuery(target)
  const { data, isError, refetch } = useQuery(options)
  const loaded = typeof data === 'string' ? target : null
  const editor = useNoteEditor(
    loaded && {
      key: `${platform}:${accountId}:${friendId}`,
      platform,
      isWritable: true,
      saved: () => client.getQueryData<string | null>(options.queryKey) ?? '',
      save: async (note) => {
        const result = await window.vrx.setFriendNote({ ...loaded, note })
        if (result.ok) {
          showFriendNote(client, loaded, note)
          saveNoteToAccount(client, loaded)
        }
        return result.ok
      }
    }
  )
  return {
    ...editor,
    loadFailed: isError || data === null,
    retryLoad: () => void refetch(),
    saved: data ?? '',
    target: loaded
  }
}
