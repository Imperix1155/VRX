import type { OwnProfile, OwnProfileChanges } from '@shared/ownProfile'
import { PlatformDataError } from '../errors'
import { ownText, recordOf } from '../replyFields'
import { VRC_STATUS_WORDS, vrcStatus } from './parseFriend'

/**
 * `GET /profile/{me}?asSelf=true`: the four fields the editor shows. VRChat's
 * 2026 profile update moved the bio here from `/users/{me}`, so a reply with no
 * `bio` at all is not an empty bio the user might then save over.
 */
export function parseVrcOwnProfile(value: unknown, accountId: string): OwnProfile {
  const raw = recordOf(value, accountId)
  if (!Object.hasOwn(raw, 'bio')) throw new PlatformDataError('The VRChat profile had no bio')
  return {
    platform: 'vrchat',
    bio: ownText(raw.bio),
    pronouns: ownText(raw.pronouns),
    status: vrcStatus(raw.status),
    statusText: ownText(raw.statusDescription)
  }
}

/**
 * The `PUT /users/{me}` body: the changed pronouns, status and status text,
 * in VRChat's words. Null when none of them changed.
 */
export function vrcOwnUserBody(changes: OwnProfileChanges): Record<string, string> | null {
  const body: Record<string, string> = {}
  if (changes.pronouns !== undefined) body.pronouns = changes.pronouns
  if (changes.status !== undefined) body.status = VRC_STATUS_WORDS[changes.status]
  if (changes.statusText !== undefined) body.statusDescription = changes.statusText
  return Object.keys(body).length > 0 ? body : null
}
