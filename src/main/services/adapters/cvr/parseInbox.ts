import {
  INBOX_NAME_MAX_LENGTH,
  INBOX_WORLD_NAME_MAX_LENGTH,
  MAX_INBOX_ENTRIES_PER_FRAME,
  isInboxId,
  type InboxEntry,
  type InboxKind
} from '@shared/inbox'
import { cvrUserId, isCvrInstanceId, isWorldId } from '@shared/platformIds'
import { withoutInstanceTag } from '@shared/worldName'
import { cleanText, readList, type ReadList } from '../replyFields'
import { wireField } from './wireField'

function parseEntry(kind: InboxKind, value: unknown): InboxEntry | null {
  // A friend request is the person who asks; the others name who sent them.
  const sender =
    kind === 'friend-request' ? value : wireField(value, kind === 'invite' ? 'User' : 'Sender')
  const senderId = cvrUserId(wireField(sender, 'Id'))
  const sourceId = kind === 'friend-request' ? senderId : wireField(value, 'Id')
  if (senderId === null || !isInboxId(sourceId)) return null
  const entry = {
    sourceId,
    kind,
    senderId,
    senderName: cleanText(wireField(sender, 'Name'), INBOX_NAME_MAX_LENGTH)
  }
  if (kind !== 'invite') return { ...entry, worldName: null }
  const world = wireField(value, 'World')
  const worldId = wireField(world, 'Id')
  const instanceId = wireField(value, 'InstanceId')
  const instanceName = cleanText(wireField(value, 'InstanceName'), INBOX_WORLD_NAME_MAX_LENGTH)
  return {
    ...entry,
    worldName:
      cleanText(wireField(world, 'Name'), INBOX_WORLD_NAME_MAX_LENGTH) ??
      (withoutInstanceTag(instanceName) || null),
    location: isCvrInstanceId(instanceId)
      ? { worldId: isWorldId('chilloutvr', worldId) ? worldId : '', instanceId }
      : null
  }
}

/**
 * The invites and requests in one frame of ChilloutVR's live connection, as
 * CVRX and chilloutvr_rs describe them (not yet seen on a real account):
 * - invites `{ Id, User: { Id, Name }, World: { Id, Name }, InstanceId, InstanceName }`
 * - invite requests `{ Id, Sender: { Id, Name } }`
 * - friend requests `{ Id, Name }`, the person who asks
 *
 * A single one is read as a list of one. Whether a frame lists everything still
 * open is unknown, so it only ever adds.
 */
export function parseCvrInboxFrame(kind: InboxKind, payload: unknown): ReadList<InboxEntry> {
  return readList(
    Array.isArray(payload) ? payload : [payload],
    (entry) => parseEntry(kind, entry),
    (entry) => entry.sourceId,
    MAX_INBOX_ENTRIES_PER_FRAME
  )
}
