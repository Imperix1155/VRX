/**
 * The names and pictures of the worlds and groups friends are in. VRChat says
 * only their ids, so each is looked up once a day, and kept for the next launch,
 * whose first friends list then has them at once.
 */
import type { AdapterEvent, Friend } from '@shared/types'
import { Lookups, type SavedLookup } from '../Lookups'
import { imageUrl, record, text } from '../replyFields'
import { smallerPicture } from './parseFriend'

const DAY_MS = 86_400_000
/** Names that arrive one after the other are saved together. */
export const VRC_NAMES_SAVE_DELAY_MS = 5_000
/** The Hot Instances group card shows the icon about 200 px wide. */
const GROUP_ICON_WIDTH = 512

export interface VrcWorldName {
  name: string
  thumbnailUrl: string | null
}

export interface VrcGroupName {
  name: string
  iconUrl: string | null
}

export interface VrcSavedNames {
  worlds: SavedLookup<VrcWorldName>[]
  groups: SavedLookup<VrcGroupName>[]
}

/** Keeps one account's names between launches (`vrcMetadataStore.ts`); it never throws. */
export interface VrcNameStore {
  load(accountId: string): VrcSavedNames | null
  save(accountId: string, names: VrcSavedNames): void
}

/** `GET /worlds/{id}`. Without a name there is nothing to show; without a picture there is. */
export function parseVrcWorldName(value: unknown): VrcWorldName | null {
  const world = record(value)
  const name = text(world?.name)
  return name === null ? null : { name, thumbnailUrl: imageUrl(world?.thumbnailImageUrl) }
}

/** `GET /groups/{id}`. */
export function parseVrcGroupName(value: unknown): VrcGroupName | null {
  const group = record(value)
  const name = text(group?.name)
  if (name === null) return null
  return { name, iconUrl: imageUrl(smallerPicture(group?.iconUrl, GROUP_ICON_WIDTH)) }
}

export class VrcNames {
  private readonly worlds: Lookups<VrcWorldName>
  private readonly groups: Lookups<VrcGroupName>
  private accountId: string | null = null
  private saving: ReturnType<typeof setTimeout> | null = null

  /** `get` asks VRChat for one path; `emit` tells whoever shows friends. */
  constructor(
    get: (path: string) => Promise<unknown>,
    private readonly emit: (event: AdapterEvent) => void,
    private readonly store: VrcNameStore
  ) {
    const platform = 'vrchat'
    this.worlds = new Lookups({
      fetch: async (id) => parseVrcWorldName(await get(`/worlds/${encodeURIComponent(id)}`)),
      freshMs: DAY_MS,
      onAnswer: (worldId, world) => {
        if (world === null) return
        const { name: worldName, thumbnailUrl } = world
        this.learned({ type: 'world-metadata', platform, worldId, worldName, thumbnailUrl })
      }
    })
    this.groups = new Lookups({
      fetch: async (id) => parseVrcGroupName(await get(`/groups/${encodeURIComponent(id)}`)),
      freshMs: DAY_MS,
      onAnswer: (groupId, group) => {
        if (group === null) return
        const { name: groupName, iconUrl: groupImageUrl } = group
        this.learned({ type: 'group-metadata', platform, groupId, groupName, groupImageUrl })
      }
    })
  }

  /** The account signed in now, or null: names never cross over to another. */
  open(accountId: string | null): void {
    if (this.saving !== null) clearTimeout(this.saving)
    this.saving = null
    this.accountId = accountId
    const saved = accountId === null ? null : this.store.load(accountId)
    this.worlds.reset(saved?.worlds)
    this.groups.reset(saved?.groups)
  }

  /**
   * Looks up what VRX does not know about the places these friends are in. It
   * follows as an event of its own, so nobody waits for it, and a late answer
   * cannot bring back where a friend was.
   */
  want(friends: readonly Friend[]): void {
    this.worlds.want(friends.map((friend) => friend.instance?.worldId ?? null))
    this.groups.want(friends.map((friend) => friend.instance?.groupId ?? null))
  }

  /** The friend, with what VRX knows about the place they are in. */
  addTo<F extends Friend>(friend: F): F {
    const { instance } = friend
    if (instance === null) return friend
    const world = this.worlds.known(instance.worldId)
    const group = this.groups.known(instance.groupId)
    return {
      ...friend,
      instance: {
        ...instance,
        ...(world && { worldName: world.name, thumbnailUrl: world.thumbnailUrl }),
        ...(group && { groupName: group.name, groupImageUrl: group.iconUrl })
      }
    }
  }

  private learned(event: AdapterEvent): void {
    this.emit(event)
    this.saving ??= setTimeout(() => {
      this.saving = null
      if (this.accountId === null) return
      const names = { worlds: this.worlds.snapshot(), groups: this.groups.snapshot() }
      this.store.save(this.accountId, names)
    }, VRC_NAMES_SAVE_DELAY_MS)
  }
}
