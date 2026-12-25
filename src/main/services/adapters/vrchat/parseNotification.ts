/**
 * VRChat's notifications as inbox entries. Only invites, invite requests and
 * friend requests get there; responses, votes and group news do not.
 */
import {
  INBOX_NAME_MAX_LENGTH,
  INBOX_WORLD_NAME_MAX_LENGTH,
  isInboxId,
  type InboxEntry,
  type InboxKind
} from '@shared/inbox'
import { vrcLocation } from '@shared/platformIds'
import { cleanText, record, type Fields } from '../replyFields'

const KIND_BY_TYPE = new Map<unknown, InboxKind>([
  ['invite', 'invite'],
  ['requestInvite', 'invite-request'],
  ['friendRequest', 'friend-request']
])

/** An object on the live connection; the REST form is the same as JSON text. */
function detailsOf(notification: Fields): Fields | null {
  const { details } = notification
  if (typeof details !== 'string') return record(details)
  try {
    return record(JSON.parse(details))
  } catch {
    return null
  }
}

/** One inbox entry, or null for a notification that is unreadable or of another kind. */
export function parseVrcNotification(value: unknown): InboxEntry | null {
  const raw = record(value)
  const kind = KIND_BY_TYPE.get(raw?.type)
  if (!raw || !kind || !isInboxId(raw.id) || !isInboxId(raw.senderUserId)) return null
  const entry = {
    sourceId: raw.id,
    kind,
    senderId: raw.senderUserId,
    senderName: cleanText(raw.senderUsername, INBOX_NAME_MAX_LENGTH)
  }
  if (kind !== 'invite') return { ...entry, worldName: null }
  const invite = detailsOf(raw)
  return {
    ...entry,
    worldName: cleanText(invite?.worldName, INBOX_WORLD_NAME_MAX_LENGTH),
    // Its `worldId` is the whole location, `wrld_…:<instance>`.
    location: vrcLocation(invite?.worldId)
  }
}

/** The notification an event is about: by its bare id, or as `notificationId`. */
export function notificationIdOf(content: unknown): string | null {
  const id = record(content)?.notificationId ?? content
  return isInboxId(id) ? id : null
}
