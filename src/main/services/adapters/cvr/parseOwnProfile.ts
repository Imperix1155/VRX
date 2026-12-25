import type { OwnProfile } from '@shared/ownProfile'
import { ownText, recordOf } from '../replyFields'

/** `GET /users/{me}`: the bio and pronouns. ChilloutVR has no status to set. */
export function parseCvrOwnProfile(value: unknown, accountId: string): OwnProfile {
  const raw = recordOf(value, accountId)
  return {
    platform: 'chilloutvr',
    bio: ownText(raw.profileBio),
    pronouns: ownText(raw.profilePronouns),
    status: null,
    statusText: null
  }
}
