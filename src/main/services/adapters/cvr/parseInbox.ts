/**
 * ChilloutVR `/users/ws` invite and request frames → inbox entries.
 *
 * 🟡 Shapes follow CVRX and chilloutvr_rs and are not yet confirmed on the live
 * wire, so both casings are read, like ONLINE_FRIENDS (PascalCase was observed
 * there):
 * - `15` INVITES: `[{ Id, User: { Id, Name }, World: { Id, Name }, InstanceId, InstanceName }]`
 * - `20` REQUEST_INVITES: `[{ Id, Sender: { Id, Name } }]`
 * - `25` FRIEND_REQUESTS: `[{ Id, Name }]`, the requesting user
 *
 * A single object is read as a one-item list. Records that fail validation are
 * skipped and the rest survive; a frame never removes anything, because it is
 * unconfirmed whether a frame lists everything still open.
 */
import {
  INBOX_NAME_MAX_LENGTH,
  INBOX_WORLD_NAME_MAX_LENGTH,
  MAX_INBOX_ENTRIES_PER_FRAME,
  boundedInboxText,
  isInboxId,
  type InboxEntry,
  type InboxKind,
  type InboxLocation
} from '@shared/inbox'
import { isRecord } from '@shared/isRecord'
import { cvrUserId, isCvrInstanceId, isWorldId } from '@shared/platformIds'
import { wireField } from './wireField'

/** `World (#123)` → `World`, matching how instance names show elsewhere. */
const INSTANCE_SUFFIX = /\s*\(#[^)]*\)\s*$/

function parseRecord(kind: InboxKind, record: Record<string, unknown>): InboxEntry | null {
  if (kind === 'friend-request') {
    const senderId = cvrUserId(wireField(record, 'Id'))
    if (senderId === null) return null
    return {
      sourceId: senderId,
      kind,
      senderId,
      senderName: boundedInboxText(wireField(record, 'Name'), INBOX_NAME_MAX_LENGTH),
      worldName: null
    }
  }

  const sourceId = wireField(record, 'Id')
  const sender = wireField(record, kind === 'invite' ? 'User' : 'Sender')
  if (!isInboxId(sourceId) || !isRecord(sender)) return null
  const senderId = cvrUserId(wireField(sender, 'Id'))
  if (senderId === null) return null

  let worldName: string | null = null
  let location: InboxLocation | null = null
  if (kind === 'invite') {
    const world = wireField(record, 'World')
    const instanceId = wireField(record, 'InstanceId')
    if (isCvrInstanceId(instanceId)) {
      const worldId = isRecord(world) ? wireField(world, 'Id') : null
      location = {
        worldId: isWorldId('chilloutvr', worldId) ? worldId : '',
        instanceId
      }
    }
    const instanceName = wireField(record, 'InstanceName')
    worldName =
      boundedInboxText(
        isRecord(world) ? wireField(world, 'Name') : null,
        INBOX_WORLD_NAME_MAX_LENGTH
      ) ??
      boundedInboxText(
        typeof instanceName === 'string' ? instanceName.replace(INSTANCE_SUFFIX, '') : null,
        INBOX_WORLD_NAME_MAX_LENGTH
      )
  }
  return {
    sourceId,
    kind,
    senderId,
    senderName: boundedInboxText(wireField(sender, 'Name'), INBOX_NAME_MAX_LENGTH),
    worldName,
    ...(kind === 'invite' ? { location } : {})
  }
}

export interface CvrInboxParse {
  entries: InboxEntry[]
  skipped: number
}

/** Every readable record in one frame, at most {@link MAX_INBOX_ENTRIES_PER_FRAME}. */
export function parseCvrInboxFrame(kind: InboxKind, payload: unknown): CvrInboxParse {
  const records = Array.isArray(payload) ? payload : isRecord(payload) ? [payload] : []
  const entries: InboxEntry[] = []
  let skipped = 0
  for (const raw of records.slice(0, MAX_INBOX_ENTRIES_PER_FRAME)) {
    const entry = isRecord(raw) ? parseRecord(kind, raw) : null
    if (entry === null) skipped++
    else entries.push(entry)
  }
  return { entries, skipped }
}
