import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LinkSnapshot, LinkedProfile } from '@shared/linkedProfiles'
import {
  changeLinkedProfile,
  linkedProfilesKey,
  linkedProfilesQuery
} from '../queries/linkedProfiles'
import type { NoteField } from './useFriendNote'
import { useNoteEditor, useUnsavedNotes } from './useNoteEditor'

function noteKey(personId: string): string {
  return `person:${personId}`
}

/** Blocks a destructive link review while a person's note holds unsaved text. */
export function usePersonNoteGuard(personIds: string[]): {
  blockedIds: string[]
  isBlocked: () => boolean
} {
  const unsaved = useUnsavedNotes(personIds.map(noteKey))
  const blocked = unsaved()
  return {
    blockedIds: personIds.filter((id) => blocked.includes(noteKey(id))),
    isBlocked: () => unsaved().length > 0
  }
}

/** The note of a linked person, kept in VRX only. Null is no person. */
export function usePersonNote(personId: string | null): NoteField {
  const queryClient = useQueryClient()
  const query = useQuery({ ...linkedProfilesQuery, enabled: personId !== null })
  const find = (snapshot: LinkSnapshot | undefined): LinkedProfile | undefined =>
    snapshot?.profiles.find((profile) => profile.id === personId)
  const held = (): LinkSnapshot | undefined => queryClient.getQueryData(linkedProfilesKey)
  const profile = find(query.data)
  const editor = useNoteEditor(
    personId === null || profile === undefined
      ? null
      : {
          key: noteKey(personId),
          platform: null,
          isWritable: !query.isError,
          saved: () => find(held())?.sharedNote ?? '',
          save: async (sharedNote) => {
            const snapshot = held()
            const current = find(snapshot)
            if (snapshot === undefined || current === undefined) return false
            const result = await changeLinkedProfile(queryClient, snapshot.lease, {
              kind: 'update',
              personId,
              expectedRevision: current.revision,
              patch: { sharedNote }
            })
            if (!result.ok && result.reason === 'stale') {
              await queryClient.fetchQuery({ ...linkedProfilesQuery, staleTime: 0 })
            }
            return result.ok
          }
        }
  )
  return {
    ...editor,
    loadFailed: personId !== null && (query.isError || (query.isSuccess && profile === undefined)),
    retryLoad: () => void query.refetch()
  }
}
