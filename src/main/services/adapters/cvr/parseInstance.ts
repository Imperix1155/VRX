import { cvrUserId } from '@shared/platformIds'
import { imageUrl, readList, record, text, wholeNumber } from '../replyFields'

/** What VRX asks an instance for: the live connection names it and no more. */
export interface CvrInstance {
  worldId: string | null
  /** The world's own name. An instance's `name` is a label its creator gave it. */
  worldName: string | null
  worldImageUrl: string | null
  groupId: string | null
  groupName: string | null
  groupImageUrl: string | null
  playerCount: number | null
  /** Who was in it when it was read, or null when the reply did not say. */
  members: Array<{ platformUserId: string; displayName: string }> | null
}

/** Most members kept from one read. */
const MAX_MEMBERS = 200

function parseMembers(value: unknown): CvrInstance['members'] {
  if (!Array.isArray(value)) return null
  return readList(
    value,
    (entry) => {
      const raw = record(entry)
      const platformUserId = cvrUserId(raw?.id)
      const displayName = text(raw?.name)
      return platformUserId === null || displayName === null
        ? null
        : { platformUserId, displayName }
    },
    (member) => member.platformUserId,
    MAX_MEMBERS
  ).items
}

/** `GET /instances/{id}`, or null when the reply is not about an instance. */
export function parseCvrInstance(value: unknown): CvrInstance | null {
  const raw = record(value)
  if (text(raw?.id) === null) return null
  const world = record(raw?.world)
  const group = record(raw?.group)
  const groupId = text(group?.id)
  const groupName = text(group?.name)
  const hasGroup = groupId !== null && groupName !== null
  return {
    worldId: text(world?.id),
    worldName: text(world?.name),
    worldImageUrl: imageUrl(world?.imageUrl),
    groupId: hasGroup ? groupId : null,
    groupName: hasGroup ? groupName : null,
    groupImageUrl: hasGroup ? imageUrl(group?.image) : null,
    playerCount: wholeNumber(raw?.currentPlayerCount),
    members: parseMembers(raw?.members)
  }
}
