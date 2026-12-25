/**
 * ChilloutVR, asked the way CVRX asks, with the user's own session. Where
 * friends are comes over the live connection (`CvrPipeline`), and so do the
 * actions about one person; the parsers say what each reply means.
 *
 * The key is the account's name and its access key. ChilloutVR may answer a
 * sign-in with a new access key, and limits how often one may sign in, so a key
 * it accepted once in this run is not shown to it again without a reason.
 *
 * There is no second factor (July 2026). If ChilloutVR adds one, `ask` answers
 * `half` and `verify2fa` sends the code, as on VRChat; the window's code prompt
 * already takes either platform.
 */
import { AVATAR_LIBRARY_MAX_ITEMS, type AvatarItem } from '@shared/avatarLibrary'
import {
  COMMUNITY_LIST_MAX_WORLDS,
  COMMUNITY_MY_GROUPS_MAX,
  COMMUNITY_PROFILE_MAX_ITEMS,
  COMMUNITY_SEARCH_MAX_RESULTS,
  type CommunityGroup,
  type CommunityWorld,
  type PersonProfile,
  type WorldList
} from '@shared/community'
import { CVR_API_BASE as API, CVR_PLATFORM, INSTANCE_CACHE_TTL_MS } from '@shared/constants'
import { GAME_FAVORITE_WORLDS_MAX } from '@shared/gameFavorites'
import type { OwnProfile, OwnProfileChanges } from '@shared/ownProfile'
import type { PersonAction } from '@shared/personActions'
import { isAvatarId, isCvrInstanceId, isUserId, isWorldId } from '@shared/platformIds'
import type { AdapterEvent, InstanceInfo, JoinMode, LoginResult } from '@shared/types'
import {
  AccountAdapter,
  failed,
  USER_AGENT,
  type AccountWiring,
  type CredentialStore,
  type RequestOptions,
  type SignIn,
  type SignInAnswer
} from './AccountAdapter'
import { parseAccountNote, type AccountNoteAdapter } from './AccountNoteAdapter'
import type { ApiAdmissionController, RequestPriority } from './ApiAdmissionController'
import type { AvatarLibraryAdapter } from './AvatarLibraryAdapter'
import type { CommunityAdapter, CommunitySearchPage } from './CommunityAdapter'
import { isValidCvrSession } from './credentialValidation'
import { buildCvrJoinUrl } from './cvr/buildCvrJoinUrl'
import { CvrPipeline } from './cvr/CvrPipeline'
import { parseCvrAvatar, parseCvrOwnAvatars, parseCvrWornAvatar } from './cvr/parseAvatars'
import {
  parseCvrGroups,
  parseCvrPlayersOnline,
  parseCvrProfile,
  parseCvrProfileWorlds,
  parseCvrSearch
} from './cvr/parseCommunity'
import {
  isCvrNonPublicRoom,
  parseCvrExploreCandidates,
  parseCvrExploreRoom,
  parseCvrExploreWorld
} from './cvr/parseExplore'
import { isCvrUserCategory, parseCvrCategories, parseCvrItemCategories } from './cvr/parseFavorites'
import { parseCvrFriends } from './cvr/parseFriends'
import { parseCvrInstance, type CvrInstance } from './cvr/parseInstance'
import { parseCvrOwnProfile } from './cvr/parseOwnProfile'
import { isNotFound, PlatformDataError, SocketClosedError, throwIfCancelled } from './errors'
import type {
  ExploreAdapter,
  ExploreRequestContext,
  ExploreRoomEvidence,
  ExploreWorldDetail,
  ExploreWorldEvidence
} from './ExploreAdapter'
import {
  isGameFavoriteId,
  type GameFavoriteChange,
  type GameFavoriteMembership,
  type GameFavoritesAdapter,
  type GameFavoritesRead
} from './GameFavoritesAdapter'
import type { HomeWorldAdapter } from './HomeWorldAdapter'
import type { FriendRoster } from './IPlatformAdapter'
import { Lookups } from './Lookups'
import type { OwnProfileAdapter } from './OwnProfileAdapter'
import {
  ActionRefusedError,
  type ActionTarget,
  type PersonActionsAdapter
} from './PersonActionsAdapter'
import type { PipelineSocket } from './ReconnectingPipeline'
import { listIn, record, recordOf, wholeNumber, type ReadList } from './replyFields'
import { SharedReads } from './SharedReads'

/** Where ChilloutVR's own app looks up worlds and rooms to discover. */
const DISCOVERY = 'https://api.chilloutvr.net'

const HEADERS = {
  'User-Agent': USER_AGENT,
  Platform: CVR_PLATFORM,
  CompatibleVersions: '0,1,2',
  MatureContentDlc: 'false'
}

/** One read of a person serves their profile, note and block state for this long. */
const PERSON_SHARE_MS = 30_000
const EXPLORE_CANDIDATES_MAX = 12
const EXPLORE_ROOMS_MAX = 100
/** Most pages VRX reads from one of the user's world categories. */
const FAVORITE_PAGES_MAX = 8

/** ChilloutVR's own category for each list, as CVRX shows them. */
const WORLD_LIST_CATEGORY: Record<WorldList, string> = {
  new: 'wrldnew',
  updated: 'wrldrecentlyupdated'
}

export interface CvrKey {
  username: string
  accessKey: string
}

export interface CvrWiring extends AccountWiring {
  socketFactory: (url: string, headers: Record<string, string>) => PipelineSocket
}

/** Everyone who is online, and where. */
type OnlineFriends = Extract<AdapterEvent, { type: 'presence-snapshot' }>

/**
 * An instance from the live connection, with what ChilloutVR said when VRX asked
 * for it. Who may enter stays as the live connection has it, which is newer.
 */
function withRoom(instance: InstanceInfo, room: CvrInstance): InstanceInfo {
  return {
    ...instance,
    worldId: room.worldId ?? instance.worldId,
    // The live connection's name is a label somebody gave the instance.
    worldName: room.worldName,
    thumbnailUrl: room.worldImageUrl,
    userCount: room.playerCount,
    groupId: room.groupId,
    groupName: room.groupName,
    groupImageUrl: room.groupImageUrl
  }
}

export class CvrAdapter
  extends AccountAdapter<CvrKey, CvrPipeline>
  implements
    ExploreAdapter,
    AvatarLibraryAdapter,
    CommunityAdapter,
    OwnProfileAdapter,
    AccountNoteAdapter,
    HomeWorldAdapter,
    GameFavoritesAdapter,
    PersonActionsAdapter
{
  private readonly people = new SharedReads(PERSON_SHARE_MS)
  /** The categories each friend is in, from the friends list and VRX's own writes. */
  private friendCategories = new Map<string, string[]>()
  /** What the live connection leaves out about the instances friends are in. */
  private readonly rooms = new Lookups<CvrInstance>({
    fetch: async (id) => {
      const url = `${API}/instances/${encodeURIComponent(id)}`
      const signal = this.lease()
      return parseCvrInstance(await this.request(url, { signal, priority: 'background' }))
    },
    freshMs: INSTANCE_CACHE_TTL_MS,
    onAnswer: (id) => {
      const { online } = this
      if (online?.entries.some(({ instance }) => instance?.instanceId === id)) {
        this.emit(this.withRooms(online))
      }
    }
  })
  /** What this live connection said last; null until it says something. */
  private online: OnlineFriends | null = null
  /** The key ChilloutVR was asked about again already. */
  private doubted: CvrKey | null = null

  constructor(
    store: CredentialStore,
    admission: ApiAdmissionController,
    protected override readonly wiring: CvrWiring
  ) {
    super('chilloutvr', store, admission, wiring)
  }

  // ── Signing in ──────────────────────────────────────────────────────────────

  protected isKey(value: unknown): value is CvrKey {
    const key = record(value)
    return (
      typeof key?.username === 'string' &&
      typeof key.accessKey === 'string' &&
      isValidCvrSession(key.username, key.accessKey)
    )
  }

  protected toText({ username, accessKey }: CvrKey): string {
    return JSON.stringify({ username, accessKey })
  }

  protected fromText(text: string): unknown {
    return JSON.parse(text)
  }

  protected headers({ username, accessKey }: CvrKey): Record<string, string> {
    return { ...HEADERS, Username: username, AccessKey: accessKey }
  }

  protected async ask(
    signIn: SignIn<CvrKey>,
    signal: AbortSignal,
    priority?: RequestPriority
  ): Promise<SignInAnswer<CvrKey>> {
    const credentials =
      'key' in signIn
        ? { AuthType: 1, Username: signIn.key.username, Password: signIn.key.accessKey }
        : { AuthType: 2, Username: signIn.username, Password: signIn.password }
    const init = (): RequestInit => ({
      method: 'POST',
      headers: { ...HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials)
    })
    const answer = await this.askSignIn(`${API}/users/auth`, init, signal, [401, 403], priority)
    if (answer === null) return { is: 'refused' }
    const user = record(record(answer.body)?.data)
    if (!this.isKey(user) || !isUserId('chilloutvr', user.userId)) {
      throw new PlatformDataError('ChilloutVR did not say who signed in')
    }
    const { username, accessKey, userId } = user
    // The id stays as it was sent: what is saved for the account goes by it.
    return {
      is: 'accepted',
      key: { username, accessKey },
      accountId: userId,
      displayName: username
    }
  }

  verify2fa(): Promise<LoginResult> {
    return Promise.resolve(failed('unsupported_2fa'))
  }

  protected override endSession(): void {
    this.people.clear()
    this.friendCategories = new Map()
    this.rooms.reset()
    this.online = null
    super.endSession()
  }

  /** A 403 is about one thing as a rule (a private instance), and at times about the key. */
  protected override onRefused(status: 401 | 403): void {
    super.onRefused(status)
    if (status === 403) void this.doubt()
  }

  /**
   * Something was refused that a dead key would be refused for as well. Asks
   * once for each key whether it still counts; without an answer it does.
   */
  private async doubt(): Promise<void> {
    const { key } = this
    const signal = this.captureLease()
    if (key === null || signal === null || this.doubted === key) return
    this.doubted = key
    let answer: SignInAnswer<CvrKey>
    try {
      answer = await this.ask({ key }, signal, 'background')
      throwIfCancelled(signal)
    } catch {
      return
    }
    if (answer.is === 'accepted') {
      if (this.holds(answer.key)) return
      // The old key stops counting the moment ChilloutVR gives out a new one.
      this.doubted = answer.key
      if (this.open(answer)) return
    } else {
      this.drop()
    }
    this.emit({ type: 'auth-invalidated', platform: this.platform })
  }

  /** Every reply is `{ message, data }`; the message is for people. */
  protected override async request(url: string, options: RequestOptions): Promise<unknown> {
    return record(await super.request(url, options))?.data
  }

  // ── Friends ─────────────────────────────────────────────────────────────────

  async getFriends(begun?: () => void): Promise<FriendRoster> {
    const reply = await this.request(`${API}/friends`, {
      signal: this.lease(),
      priority: 'default',
      isAutomatic: true,
      begun
    })
    const { friends, complete, categories } = parseCvrFriends(reply)
    // Nothing at all because of a failure is not the same as having no friends.
    if (!complete && friends.length === 0) {
      throw new PlatformDataError('No ChilloutVR friend could be read')
    }
    this.friendCategories = categories
    return { friends, completeness: complete ? 'complete' : 'partial' }
  }

  protected liveConnection(): CvrPipeline {
    return new CvrPipeline({
      ...this.liveDeps(),
      onEvent: (event) => this.onLiveEvent(event),
      onUpgradeRefused: () => void this.doubt(),
      headers: this.headers(this.key!),
      socketFactory: this.wiring.socketFactory
    })
  }

  private onLiveEvent(event: AdapterEvent): void {
    // Who was online on the last connection says nothing about this one.
    if (event.type === 'connection') this.online = null
    if (event.type !== 'presence-snapshot') {
      this.emit(event)
      return
    }
    this.online = event
    this.emit(this.withRooms(event))
    this.rooms.want(event.entries.map(({ instance }) => instance?.instanceId ?? null))
  }

  private withRooms(online: OnlineFriends): OnlineFriends {
    const entries = online.entries.map((entry) => {
      const { instance } = entry
      const room = instance === null ? null : this.rooms.known(instance.instanceId)
      return room === null ? entry : { ...entry, instance: withRoom(instance!, room) }
    })
    return { ...online, entries }
  }

  /** Who else was in an instance, when VRX looked it up already. This asks for nothing. */
  instanceMembers(instanceId: string): CvrInstance['members'] {
    return this.rooms.peek(instanceId)?.members ?? null
  }

  buildJoinUrl({ instanceId }: InstanceInfo, mode: JoinMode): string | null {
    return buildCvrJoinUrl(instanceId, mode)
  }

  selfInvite(): Promise<void> {
    return Promise.reject(new Error('ChilloutVR has no invites to oneself'))
  }

  // ── What the user does about one person ─────────────────────────────────────
  // It goes out over the live connection, which gives no answer: a new friends
  // list then shows that ChilloutVR took it.

  canAct(): boolean {
    return this.live?.isConnected() ?? false
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- a refusal is a rejection
  async act(action: PersonAction, { userId }: ActionTarget, lease: AbortSignal): Promise<void> {
    if (!isUserId('chilloutvr', userId) || userId === this.accountId?.toLowerCase()) {
      throw new ActionRefusedError('Nobody VRX can do this to on ChilloutVR')
    }
    throwIfCancelled(lease)
    this.admission.throwIfCoolingDown()
    if (!this.live?.send(action, userId)) throw new SocketClosedError()
  }

  // ── People, worlds and groups ───────────────────────────────────────────────

  private readPerson(userId: string, lease: AbortSignal): Promise<unknown> {
    return this.request(`${API}/users/${this.checked(isUserId, userId)}`, { signal: lease })
  }

  async getProfile(userId: string, lease: AbortSignal): Promise<PersonProfile | null> {
    try {
      const reply = this.people.shared(userId, () => this.readPerson(userId, lease))
      return parseCvrProfile(await reply, userId)
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }
  }

  async getBlocked(userId: string, lease: AbortSignal): Promise<boolean | null> {
    const reply = await this.people.shared(userId, () => this.readPerson(userId, lease))
    const { isBlocked } = recordOf(reply, userId)
    return typeof isBlocked === 'boolean' ? isBlocked : null
  }

  async getProfileWorlds(userId: string, lease: AbortSignal): Promise<ReadList<CommunityWorld>> {
    const url = `${API}/users/${this.checked(isUserId, userId)}/worlds`
    const reply = await this.request(url, { signal: lease })
    return parseCvrProfileWorlds(reply, COMMUNITY_PROFILE_MAX_ITEMS)
  }

  async getProfileGroups(userId: string, lease: AbortSignal): Promise<ReadList<CommunityGroup>> {
    const url = `${API}/users/${this.checked(isUserId, userId)}/groups`
    const reply = await this.request(url, { signal: lease })
    return parseCvrGroups(reply, false, COMMUNITY_PROFILE_MAX_ITEMS)
  }

  async getMyGroups(lease: AbortSignal): Promise<ReadList<CommunityGroup>> {
    const reply = await this.request(`${API}/groups`, { signal: lease })
    return parseCvrGroups(reply, true, COMMUNITY_MY_GROUPS_MAX)
  }

  async search(term: string, lease: AbortSignal): Promise<CommunitySearchPage> {
    // The text is one step of the address, which "." and ".." cannot be.
    if (term === '.' || term === '..') return { people: [], worlds: [] }
    const url = `${API}/search/${encodeURIComponent(term)}`
    return parseCvrSearch(await this.request(url, { signal: lease }), COMMUNITY_SEARCH_MAX_RESULTS)
  }

  async getWorldList(list: WorldList, lease: AbortSignal): Promise<ExploreWorldEvidence[]> {
    const { entries } = await this.worldsIn(WORLD_LIST_CATEGORY[list], 0, { signal: lease })
    return parseCvrExploreCandidates({ entries: entries.slice(0, COMMUNITY_LIST_MAX_WORLDS) })
  }

  async getPlayersOnline(lease: AbortSignal): Promise<number> {
    const url = `${DISCOVERY}/1/public/userstats`
    return parseCvrPlayersOnline(await this.request(url, { signal: lease }))
  }

  /** One page of a world category: one of ChilloutVR's own, or one the user made. */
  private async worldsIn(
    category: string,
    page: number,
    options: RequestOptions
  ): Promise<{ entries: unknown[]; pages: number }> {
    const query = `page=${page}&sort=Default&direction=Ascending`
    const reply = record(
      await this.request(`${DISCOVERY}/2/worlds/list/${category}?${query}`, options)
    )
    return { entries: listIn(reply?.entries), pages: wholeNumber(reply?.totalPages) ?? 1 }
  }

  // ── Public worlds and rooms ─────────────────────────────────────────────────

  async getExploreCandidates(context: ExploreRequestContext): Promise<ExploreWorldEvidence[]> {
    const { entries } = await this.worldsIn('wrldactive', 0, context)
    return parseCvrExploreCandidates({ entries: entries.slice(0, EXPLORE_CANDIDATES_MAX) })
  }

  private world(worldId: string, options: RequestOptions): Promise<unknown> {
    return this.request(`${DISCOVERY}/1/worlds/${this.checked(isWorldId, worldId)}`, options)
  }

  async getExploreWorld(
    worldId: string,
    context: ExploreRequestContext
  ): Promise<ExploreWorldDetail> {
    const world = record(await this.world(worldId, context))
    const rooms = listIn(world?.instances)
    const shown = { ...world, instances: rooms.slice(0, EXPLORE_ROOMS_MAX) }
    const detail = parseCvrExploreWorld(shown, worldId)
    if (!detail) throw new PlatformDataError('Unreadable ChilloutVR world')
    return rooms.length > EXPLORE_ROOMS_MAX ? { ...detail, roomsComplete: false } : detail
  }

  async getExploreRoom(
    { worldId, instanceId }: { worldId: string; instanceId: string },
    context: ExploreRequestContext
  ): Promise<ExploreRoomEvidence | null> {
    if (!isWorldId('chilloutvr', worldId) || !isCvrInstanceId(instanceId)) {
      throw new PlatformDataError('Not a ChilloutVR room')
    }
    const url = `${DISCOVERY}/1/instances/${encodeURIComponent(instanceId)}`
    const room = record(await this.request(url, context))
    if (room?.id !== instanceId || record(room.world)?.id !== worldId) {
      throw new PlatformDataError('The reply was not about that ChilloutVR room')
    }
    const evidence = parseCvrExploreRoom(room, worldId, instanceId)
    if (evidence === null && !isCvrNonPublicRoom(room)) {
      throw new PlatformDataError('ChilloutVR did not say who may enter the room')
    }
    return evidence
  }

  // ── The user's own avatars, profile and home ────────────────────────────────

  async getOwnAvatars(lease: AbortSignal): Promise<ReadList<AvatarItem>> {
    const owner = { userId: this.me, name: this.displayName }
    const reply = await this.request(`${API}/avatars`, { signal: lease })
    return parseCvrOwnAvatars(reply, owner, AVATAR_LIBRARY_MAX_ITEMS)
  }

  async getCurrentAvatar(lease: AbortSignal): Promise<AvatarItem | null> {
    const { me } = this
    return parseCvrWornAvatar(await this.readPerson(me, lease), me)
  }

  async getAvatarDetails(avatarId: string, lease: AbortSignal): Promise<AvatarItem> {
    const url = `${API}/avatars/${this.checked(isAvatarId, avatarId)}`
    const avatar = parseCvrAvatar(await this.request(url, { signal: lease }))
    if (avatar?.avatarId !== avatarId.toLowerCase()) {
      throw new PlatformDataError('Unreadable ChilloutVR avatar')
    }
    return avatar
  }

  /** ChilloutVR puts an avatar on for a GET. */
  async switchAvatar(avatarId: string, lease: AbortSignal): Promise<void> {
    const url = `${API}/avatars/${this.checked(isAvatarId, avatarId)}/switchAvatar`
    await this.request(url, { signal: lease })
  }

  /** ChilloutVR sets the home world for a GET. */
  async setHomeWorld(worldId: string, lease: AbortSignal): Promise<void> {
    await this.request(`${API}/worlds/${this.checked(isWorldId, worldId)}/sethome`, {
      signal: lease
    })
  }

  async getOwnProfile(lease: AbortSignal): Promise<OwnProfile> {
    const { me } = this
    return parseCvrOwnProfile(await this.readPerson(me, lease), me)
  }

  /** Each field is a form of its own, as CVRX sends them. */
  async saveOwnProfile({ bio, pronouns }: OwnProfileChanges, lease: AbortSignal): Promise<void> {
    const save = async (field: string, value: string | undefined): Promise<void> => {
      if (value === undefined) return
      const body = new FormData()
      body.append(field, value)
      await this.request(`${API}/users/self`, { signal: lease, method: 'POST', body })
    }
    await save('ProfileBio', bio)
    await save('ProfilePronouns', pronouns)
  }

  // ── The user's own favorites and notes ──────────────────────────────────────

  friendFavoriteGroups(): ReadonlyMap<string, readonly string[]> {
    return this.friendCategories
  }

  async readGameFavorites(
    lease: AbortSignal,
    priority: RequestPriority = 'background'
  ): Promise<GameFavoritesRead> {
    const options = { signal: lease, priority }
    const groups = parseCvrCategories(await this.request(`${API}/categories`, options))
    const worlds = new Map<string, GameFavoriteMembership[]>()
    const worldEvidence: ExploreWorldEvidence[] = []
    for (const { key } of groups.world) {
      let pages = 1
      for (let page = 0; page < Math.min(pages, FAVORITE_PAGES_MAX); page++) {
        if (worlds.size >= GAME_FAVORITE_WORLDS_MAX) break
        const reply = await this.worldsIn(key, page, options)
        pages = reply.pages
        for (const world of parseCvrExploreCandidates(reply)) {
          const memberships = worlds.get(world.worldId)
          if (!memberships) {
            worlds.set(world.worldId, [{ key, entryId: null }])
            worldEvidence.push({ ...world, sourceOrder: worldEvidence.length })
          } else if (memberships.every((membership) => membership.key !== key)) {
            memberships.push({ key, entryId: null })
          }
        }
      }
    }
    return { oneGroupPerItem: false, groups, friends: null, worlds, worldEvidence }
  }

  /**
   * A write names every category of the friend or world, so VRX reads them right
   * before: one set in the game since the last read is kept.
   */
  async writeGameFavorite(
    { kind, id, group, on, groups }: GameFavoriteChange,
    lease: AbortSignal
  ): Promise<GameFavoriteMembership[]> {
    if (!isGameFavoriteId('chilloutvr', kind, id) || !isCvrUserCategory(kind, group.key)) {
      throw new PlatformDataError('Not a ChilloutVR favorite')
    }
    const options = { signal: lease }
    const item = kind === 'friend' ? this.readPerson(id, lease) : this.world(id, options)
    const now = parseCvrItemCategories(await item, id).filter((key) => isCvrUserCategory(kind, key))
    const others = new Set(now.filter((key) => key !== group.key))
    const next = on ? [...others, group.key] : [...others]
    if (on !== now.includes(group.key)) {
      const CategoryType = kind === 'friend' ? 'Friends' : 'Worlds'
      const body = { Uuid: id, CategoryType, Categories: next }
      await this.request(`${API}/categories/assign`, { ...options, method: 'POST', body })
    }
    if (kind === 'friend') this.friendCategories.set(id, next)
    return next
      .filter((key) => groups.some((known) => known.key === key))
      .map((key) => ({ key, entryId: null }))
  }

  async readAccountNote(userId: string, lease: AbortSignal): Promise<string | null> {
    // Always asked again: a save must see what the account holds now.
    const reply = await this.people.fresh(userId, () => this.readPerson(userId, lease))
    return parseAccountNote(reply, userId)
  }

  async writeAccountNote(userId: string, note: string, lease: AbortSignal): Promise<void> {
    const url = `${API}/users/${this.checked(isUserId, userId)}/note`
    await this.request(url, { signal: lease, method: 'POST', body: { note } })
  }
}
