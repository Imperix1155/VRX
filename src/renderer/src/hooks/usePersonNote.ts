import { useQueryClient } from '@tanstack/react-query'
import type { LinkedProfile } from '@shared/linkedProfiles'
import {
  changeLinkedProfile,
  linkedProfilesKey,
  useLinkedProfiles
} from '../queries/linkedProfiles'
import type { NoteField } from './useFriendNote'
import { useNoteEditor } from './useNoteEditor'

/** The user's note about a linked person. It stays in VRX. */
export function usePersonNote(personId: string): NoteField {
  const client = useQueryClient()
  const { isSuccess, isError, refetch } = useLinkedProfiles()
  const editor = useNoteEditor({
    key: `person:${personId}`,
    platform: null,
    isWritable: isSuccess,
    saved: () =>
      client.getQueryData<LinkedProfile[]>(linkedProfilesKey)?.find(({ id }) => id === personId)
        ?.sharedNote ?? '',
    save: async (sharedNote) =>
      (await changeLinkedProfile(client, { kind: 'update', personId, patch: { sharedNote } })).ok
  })
  return { ...editor, loadFailed: isError, retryLoad: () => void refetch() }
}
