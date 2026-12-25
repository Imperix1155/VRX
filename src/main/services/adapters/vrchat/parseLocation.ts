import type { InstanceInfo } from '@shared/types'
import { opennessFor, parseInstanceType, parseTags } from './parseInstanceType'

/**
 * VRChat's location text, `<worldId>:<instanceId>[~tag(value)]…`, as the
 * instance it names; the world's and the group's names are looked up later.
 * Null when it names none VRX can show: empty, `private`, `offline` and
 * `traveling`, which also come as `traveling:traveling`, so only a real world
 * id counts.
 */
export function parseLocation(location: unknown): InstanceInfo | null {
  if (typeof location !== 'string' || !location.startsWith('wrld_')) return null
  const colon = location.indexOf(':')
  const instanceId = location.slice(colon + 1)
  if (colon === -1 || instanceId === '') return null

  const type = parseInstanceType(instanceId)
  const tags = parseTags(instanceId)
  return {
    worldId: location.slice(0, colon),
    instanceId,
    worldName: null,
    thumbnailUrl: null,
    type,
    openness: opennessFor(type),
    isGroup: type === 'group-public' || type === 'group-plus' || type === 'group',
    groupName: null,
    groupId: tags.get('group') || null,
    groupImageUrl: null,
    region: tags.get('region') || null,
    userCount: null
  }
}
