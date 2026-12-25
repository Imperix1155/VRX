import type { LinkChange, LinkedProfile } from '@shared/linkedProfiles'
import type { LinkedPersonMember } from '@shared/types'
import type { LinkGraphStore } from '../linkGraphStore'

export function findByMember(
  store: LinkGraphStore,
  member: LinkedPersonMember
): LinkedProfile | null {
  const isMember = (own: LinkedPersonMember): boolean =>
    own.platform === member.platform &&
    own.platformAccountId === member.platformAccountId &&
    own.friendId === member.friendId
  return store.list().find((profile) => profile.members.some(isMember)) ?? null
}

/** Applies a change and returns the link it made or changed; an unlink, the one it removed. */
export function applyTo(store: LinkGraphStore, change: LinkChange): LinkedProfile {
  const before = store.list()
  const { profiles } = store.apply(change)
  const profile =
    change.kind === 'replace'
      ? findByMember(store, change.members[0])
      : (change.kind === 'unlink' ? before : profiles).find((own) => own.id === change.personId)
  if (!profile) throw new Error('fixture change left no profile')
  return profile
}
