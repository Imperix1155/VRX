/**
 * VRChat, asked the way its website and VRCX ask, with the user's own session.
 * Where friends are and what arrives for the inbox comes over the live
 * connection (`VrcPipeline`); the parsers say what each reply means.
 *
 * The key is the session's cookies: `auth`, and `twoFactorAuth` once a code was
 * accepted. VRChat may ask for a code again while `auth` still counts, so a
 * refused request alone never signs anyone out: the status check decides.
 */
import { AVATAR_LIBRARY_MAX_ITEMS, type AvatarItem } from '@shared/avatarLibrary'
import {
  COMMUNITY_CACHE_MS,
  COMMUNITY_LIST_MAX_WORLDS,
  COMMUNITY_MY_GROUPS_MAX,
  COMMUNITY_PROFILE_MAX_ITEMS,
  COMMUNITY_SEARCH_MAX_RESULTS,
  type CommunityGroup,
  type CommunityWorld,
  type PersonProfile,
  type WorldList
} from '@shared/community'
import { VRC_API_BASE as API } from '@shared/constants'
import { GAME_FAVORITE_FRIENDS_MAX, GAME_FAVORITE_WORLDS_MAX } from '@shared/gameFavorites'
import type { OwnProfile, OwnProfileChanges, OwnStatus } from '@shared/ownProfile'
import type { PersonAction } from '@shared/personActions'
import { isAvatarId, isUserId, isWorldId, vrcLocation } from '@shared/platformIds'
import type { AdapterEvent, InstanceInfo, LoginResult } from '@shared/types'
import type { WorldRating, WorldRatingValue } from '@shared/worldRating'
import { isPlatformId } from '../accountSession'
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
import { isValidVrcSessionCookie } from './credentialValidation'
import {
  AuthError,
  HttpStatusError,
  isAboutAsking,
  isNotFound,
  PlatformDataError,
  signInFailure,
  throwIfCancelled
} from './errors'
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
import type { OwnProfileAdapter } from './OwnProfileAdapter'
import {
  ActionRefusedError,
  type ActionTarget,
  type PersonActionsAdapter
} from './PersonActionsAdapter'
import type { PipelineSocket } from './ReconnectingPipeline'
import { listIn, readList, record, text, type ReadList } from './replyFields'
import { SharedReads } from './SharedReads'
import { vrcActionRequest } from './vrchat/actionRequest'
import { buildJoinUrl } from './vrchat/buildJoinUrl'
import { fetchFriends } from './vrchat/fetchFriends'
import {
  instanceLabels,
  parseInstanceOptions,
  type InstanceOptions
} from './vrchat/instanceOptions'
import { parseVrcAvatar } from './vrchat/parseAvatars'
import { parseVrcBlockList } from './vrchat/parseBlocked'
import {
  parseVrcGroups,
  parseVrcPeople,
  parseVrcPlayersOnline,
  parseVrcProfile,
  parseVrcProfileWorlds
} from './vrchat/parseCommunity'
import {
  parseVrcExploreCandidates,
  parseVrcExplorePublicAccess,
  parseVrcExploreRoom,
  parseVrcExploreWorld
} from './vrchat/parseExplore'
import {
  parseVrcAddedFavorite,
  parseVrcFavoriteGroups,
  parseVrcFriendFavorites,
  parseVrcGroupKey,
  parseVrcWorldFavorites
} from './vrchat/parseFavorites'
import { parseVrcStates, vrcStatus } from './vrchat/parseFriend'
import { parseVrcOwnProfile, vrcOwnUserBody } from './vrchat/parseOwnProfile'
import { parseWorldRating } from './vrchat/parseWorldRating'
import { VrcNames, type VrcNameStore } from './vrchat/VrcNames'
import { VrcPipeline } from './vrchat/VrcPipeline'
import type { WorldRatingAdapter } from './WorldRatingAdapter'

/** One read of a person serves their profile and their note for this long. */
const PERSON_SHARE_MS = 30_000
/** The most entries VRChat puts in one page of a list. */
const PAGE_SIZE = 100
const EXPLORE_CANDIDATES_MAX = 12
const EXPLORE_ROOMS_MAX = 100
/** The names of categories and vibes hardly ever change. */
const ROOM_OPTIONS_MS = 86_400_000
const ROOM_OPTIONS_RETRY_MS = 60_000

/** What VRCX sorts by for each list. */
const WORLD_LIST_SORT: Record<WorldList, string> = {
  new: 'publicationDate',
  updated: 'updated'
}

export interface VrcWiring extends AccountWiring {
  socketFactory: (url: string) => PipelineSocket
  /** The status the user has now, whenever VRChat says it. A read brings the
   *  ticket taken as it went out, so an old answer cannot undo newer news. */
  onOwnStatus: (status: OwnStatus, asOf?: number) => void
  ownStatusTicket: () => number
  names: VrcNameStore
}

/** `name=value` out of cookies, or out of the lines that set them. */
function cookiePart(cookies: string, name: string): string | null {
  return cookies.split(/;\s*/).find((part) => part.startsWith(`${name}=`)) ?? null
}

function basicAuth(username: string, password: string): string {
  const pair = `${encodeURIComponent(username)}:${encodeURIComponent(password)}`
  return `Basic ${Buffer.from(pair).toString('base64')}`
}

/** Whether VRChat knows the session but wants the second factor. */
function wantsCode(me: Record<string, unknown> | null): me is { requiresTwoFactorAuth: unknown[] } {
  return Array.isArray(me?.requiresTwoFactorAuth) && me.requiresTwoFactorAuth.length > 0
}

/** The avatar VRX asked for. An unreadable one is a failed read, never "none". */
function theAvatar(value: unknown): AvatarItem {
  const avatar = parseVrcAvatar(value)
  if (avatar === null) throw new PlatformDataError('Unreadable VRChat avatar')
  return avatar
}

export class VrcAdapter
  extends AccountAdapter<string, VrcPipeline>
  implements
    ExploreAdapter,
    AvatarLibraryAdapter,
    CommunityAdapter,
    OwnProfileAdapter,
    AccountNoteAdapter,
    HomeWorldAdapter,
    WorldRatingAdapter,
    GameFavoritesAdapter,
    PersonActionsAdapter
{
  private readonly names: VrcNames
  private readonly people = new SharedReads(PERSON_SHARE_MS)
  /** Everyone the user blocks, for each profile that opens. */
  private readonly blocks = new SharedReads<ReadList<string>>(COMMUNITY_CACHE_MS)
  /** One read of the room options at a time, and what the last one said. */
  private readonly optionReads = new SharedReads<InstanceOptions>(0)
  private options: { names: InstanceOptions; until: number } | null = null
  /** The cookie VRChat refused a live token for once already. */
  private refusedToken: string | null = null

  constructor(
    store: CredentialStore,
    admission: ApiAdmissionController,
    protected override readonly wiring: VrcWiring
  ) {
    super('vrchat', store, admission, wiring)
    this.names = new VrcNames(
      (path) => this.request(`${API}${path}`, { signal: this.lease(), priority: 'background' }),
      (event) => this.emit(event),
      wiring.names
    )
  }

  // ── Signing in ──────────────────────────────────────────────────────────────

  protected isKey(value: unknown): value is string {
    return (
      typeof value === 'string' &&
      isValidVrcSessionCookie(value) &&
      cookiePart(value, 'auth') !== null
    )
  }

  protected toText(cookie: string): string {
    return cookie
  }

  protected fromText(text: string): unknown {
    return text
  }

  protected headers(cookie: string): Record<string, string> {
    return { 'User-Agent': USER_AGENT, Cookie: cookie }
  }

  protected async ask(signIn: SignIn<string>, signal: AbortSignal): Promise<SignInAnswer<string>> {
    const headers =
      'key' in signIn
        ? this.headers(signIn.key)
        : {
            'User-Agent': USER_AGENT,
            Authorization: basicAuth(signIn.username, signIn.password)
          }
    const answer = await this.askSignIn(`${API}/auth/user`, () => ({ headers }), signal, [401])
    if (answer === null) return { is: 'refused' }
    const key = 'key' in signIn ? signIn.key : cookiePart(answer.cookies, 'auth')
    if (!this.isKey(key)) throw new PlatformDataError('VRChat gave out no session')
    const me = record(answer.body)
    if (wantsCode(me)) {
      // 'otp' beside 'totp' means recovery codes, never an emailed one.
      const isEmail = me.requiresTwoFactorAuth.some((kind) => /^emailotp$/i.test(String(kind)))
      return { is: 'half', key, needsCode: isEmail ? 'email' : 'totp' }
    }
    const displayName = text(me?.displayName)
    if (!me || !isPlatformId(me.id) || displayName === null) {
      throw new PlatformDataError('VRChat did not say who signed in')
    }
    const accountId = me.id
    const onOpen = (): void => {
      this.names.open(accountId)
      this.noteOwnStatus(me.status)
    }
    return { is: 'accepted', key, accountId, displayName, onOpen }
  }

  async verify2fa(code: string): Promise<LoginResult> {
    const signal = this.startSignIn()
    let cookie: string | null
    try {
      cookie = await this.sendCode(code, signal)
      throwIfCancelled(signal)
    } catch (error) {
      return failed(signInFailure(error))
    }
    if (cookie === null) return failed('invalid_2fa_code')
    // The code counts once, whether or not VRChat then says whose session this
    // is. When it does not, another try only asks that again.
    this.key = cookie
    this.needsCode = null
    return this.signIn({ key: cookie }, 'invalid_2fa_code', signal)
  }

  /** The session's cookies with the code accepted, or null when it was wrong. */
  private async sendCode(code: string, signal: AbortSignal): Promise<string | null> {
    const { key, needsCode } = this
    // Nobody is signing in, or VRChat accepted the code already.
    if (key === null || needsCode === null) return key
    // Authenticator codes and emailed codes each have their own address. The
    // third one, `otp`, takes recovery codes only.
    const kind = needsCode === 'email' ? 'emailotp' : 'totp'
    const init = (): RequestInit => ({
      method: 'POST',
      headers: { ...this.headers(key), 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    })
    const url = `${API}/auth/twofactorauth/${kind}/verify`
    const answer = await this.askSignIn(url, init, signal, [400, 401, 403])
    if (answer === null || record(answer.body)?.verified !== true) return null
    // The old `twoFactorAuth` has run out; kept beside the new one, it would
    // be the one that counts.
    const parts = [
      cookiePart(answer.cookies, 'auth') ?? cookiePart(key, 'auth'),
      cookiePart(answer.cookies, 'twoFactorAuth')
    ]
    const cookie = parts.filter((part) => part !== null).join('; ')
    if (!this.isKey(cookie)) throw new PlatformDataError('VRChat gave out an unusable session')
    return cookie
  }

  protected override endSession(): void {
    this.people.clear()
    this.blocks.clear()
    this.options = null
    this.names.open(null)
    super.endSession()
  }

  /** What the picture cache asks VRChat's own hosts with. */
  pictureSession(): { signal: AbortSignal; cookie: string } | null {
    const signal = this.captureLease()
    return signal && this.key !== null ? { signal, cookie: this.key } : null
  }

  private noteOwnStatus(word: unknown, asOf?: number): void {
    const status = vrcStatus(word)
    if (status !== null) this.wiring.onOwnStatus(status, asOf)
  }

  // ── Friends ─────────────────────────────────────────────────────────────────

  async getFriends(begun?: () => void): Promise<FriendRoster> {
    const signal = this.lease()
    const get = (path: string, onSent?: () => void): Promise<unknown> =>
      this.request(`${API}${path}`, {
        signal,
        priority: 'default',
        isAutomatic: true,
        begun: onSent
      })
    let asOf: number | undefined
    const me = record(
      await get('/auth/user', () => {
        asOf = this.wiring.ownStatusTicket()
        begun?.()
      })
    )
    if (wantsCode(me)) {
      this.sessionRefused()
      throw new AuthError(401)
    }
    const stateOf = me && parseVrcStates(me)
    if (!stateOf) throw new PlatformDataError('VRChat did not say where the friends are')
    // The live connection tells nothing that changed while it was down.
    this.noteOwnStatus(me.status, asOf)
    const { friends, completeness } = await fetchFriends(get, stateOf)
    this.names.want(friends)
    return { friends: friends.map((friend) => this.names.addTo(friend)), completeness }
  }

  protected liveConnection(signal: AbortSignal): VrcPipeline {
    return new VrcPipeline({
      ...this.liveDeps(),
      onEvent: (event) => this.emit(this.withNames(event)),
      onOwnStatus: (status) => this.wiring.onOwnStatus(status),
      tokenProvider: () => this.liveToken(signal),
      socketFactory: this.wiring.socketFactory
    })
  }

  private withNames(event: AdapterEvent): AdapterEvent {
    if (!('friend' in event)) return event
    this.names.want([event.friend])
    return { ...event, friend: this.names.addTo(event.friend) }
  }

  /**
   * VRChat gives out a token for the session and so checks that it still
   * counts. A refusal ends the session. When the status check that follows
   * accepts the same cookie after all, a second refusal is about the token
   * alone, and the cookie's own value goes out instead, as after any failure.
   */
  private async liveToken(signal: AbortSignal): Promise<string> {
    const cookie = this.key!
    const init = (): RequestInit => ({ headers: this.headers(cookie) })
    try {
      const answer = await this.askSignIn(`${API}/auth`, init, signal, [401], 'default')
      throwIfCancelled(signal)
      const token = text(record(answer?.body)?.token)
      if (token !== null) {
        this.refusedToken = null
        return token
      }
      if (answer === null && this.refusedToken !== cookie) {
        this.refusedToken = cookie
        this.sessionRefused()
      }
    } catch {
      /* the cookie's own value works as well */
    }
    return cookiePart(cookie, 'auth')!.slice('auth='.length)
  }

  buildJoinUrl({ worldId, instanceId, region }: InstanceInfo): string | null {
    // The link cannot say whether to start in VR: VRChat's own setting decides.
    return buildJoinUrl(worldId, instanceId, region ?? undefined)
  }

  async selfInvite(location: string): Promise<void> {
    if (vrcLocation(location) === null) throw new PlatformDataError('Not a VRChat location')
    // VRChat takes the location as it is, not encoded.
    const url = `${API}/invite/myself/to/${location}`
    await this.request(url, { signal: this.lease(), method: 'POST', body: {} })
  }

  // ── What the user does about one person ─────────────────────────────────────

  canAct(): boolean {
    return true
  }

  async act(action: PersonAction, target: ActionTarget, lease: AbortSignal): Promise<void> {
    const { userId } = target
    if (!isUserId('vrchat', userId) || userId === this.accountId) {
      throw new ActionRefusedError('Nobody VRX can do this to on VRChat')
    }
    const { path, ...write } = vrcActionRequest(action, target)
    try {
      await this.request(`${API}${path}`, { signal: lease, ...write })
    } catch (error) {
      const isAnswer = error instanceof HttpStatusError || error instanceof AuthError
      const status = isAnswer ? error.status : undefined
      if (status === undefined || status === 401 || status >= 500) throw error
      throw new ActionRefusedError(`VRChat refused the action (HTTP ${status})`, error)
    }
    // VRChat's own message says the same a moment later.
    if (action === 'unfriend') {
      this.emit({ type: 'friend-removed', platform: 'vrchat', platformUserId: userId })
    }
    if (action === 'block' || action === 'unblock') this.blocks.clear()
  }

  // ── People, worlds and groups ───────────────────────────────────────────────

  async getProfile(userId: string, lease: AbortSignal): Promise<PersonProfile | null> {
    try {
      const reply = this.people.shared(userId, () => this.readPerson(userId, lease))
      return parseVrcProfile(await reply, userId)
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }
  }

  private readPerson(userId: string, lease: AbortSignal): Promise<unknown> {
    return this.request(`${API}/users/${this.checked(isUserId, userId)}`, { signal: lease })
  }

  /** From everything the user did about others, asked for as VRCX does, whole. */
  async getBlocked(userId: string, lease: AbortSignal): Promise<boolean | null> {
    const blocked = await this.blocks.shared('mine', async () => {
      const url = `${API}/auth/user/playermoderations`
      return parseVrcBlockList(await this.request(url, { signal: lease }))
    })
    if (blocked.items.includes(userId)) return true
    return blocked.complete ? false : null
  }

  async getProfileWorlds(userId: string, lease: AbortSignal): Promise<ReadList<CommunityWorld>> {
    const query = new URLSearchParams({
      userId: this.checked(isUserId, userId),
      releaseStatus: 'public',
      sort: 'updated',
      order: 'descending',
      n: String(COMMUNITY_PROFILE_MAX_ITEMS)
    })
    const reply = await this.request(`${API}/worlds?${query}`, { signal: lease })
    return parseVrcProfileWorlds(reply, COMMUNITY_PROFILE_MAX_ITEMS)
  }

  async getProfileGroups(userId: string, lease: AbortSignal): Promise<ReadList<CommunityGroup>> {
    const url = `${API}/users/${this.checked(isUserId, userId)}/groups`
    const reply = await this.request(url, { signal: lease })
    return parseVrcGroups(reply, null, COMMUNITY_PROFILE_MAX_ITEMS)
  }

  async getMyGroups(lease: AbortSignal): Promise<ReadList<CommunityGroup>> {
    const { me } = this
    const url = `${API}/users/${me}/groups`
    return parseVrcGroups(await this.request(url, { signal: lease }), me, COMMUNITY_MY_GROUPS_MAX)
  }

  async search(term: string, lease: AbortSignal): Promise<CommunitySearchPage> {
    const max = COMMUNITY_SEARCH_MAX_RESULTS
    const query = new URLSearchParams({ search: term, n: String(max) })
    const found = await this.request(`${API}/users?${query}`, { signal: lease })
    const people = parseVrcPeople(found, max).items
    const worlds = await this.publicWorlds({ search: term, sort: 'relevance' }, max, lease)
    return { people, worlds }
  }

  getWorldList(list: WorldList, lease: AbortSignal): Promise<ExploreWorldEvidence[]> {
    const query = { sort: WORLD_LIST_SORT[list], order: 'descending' }
    return this.publicWorlds(query, COMMUNITY_LIST_MAX_WORLDS, lease)
  }

  private async publicWorlds(
    query: Record<string, string>,
    max: number,
    lease: AbortSignal
  ): Promise<ExploreWorldEvidence[]> {
    const search = new URLSearchParams({ ...query, tag: 'system_approved', n: String(max) })
    const worlds = listIn(await this.request(`${API}/worlds?${search}`, { signal: lease }))
    return parseVrcExploreCandidates(worlds.slice(0, max))
  }

  async getPlayersOnline(lease: AbortSignal): Promise<number> {
    return parseVrcPlayersOnline(await this.request(`${API}/visits`, { signal: lease }))
  }

  /** Every entry of a list that comes in pages, up to `max`. */
  private async readPages(
    path: string,
    query: Record<string, string>,
    max: number,
    options: RequestOptions
  ): Promise<unknown[]> {
    const entries: unknown[] = []
    while (entries.length < max) {
      const place = { n: String(PAGE_SIZE), offset: String(entries.length) }
      const search = new URLSearchParams({ ...query, ...place })
      const page = listIn(await this.request(`${API}${path}?${search}`, options))
      entries.push(...page)
      if (page.length < PAGE_SIZE) break
    }
    return entries
  }

  // ── Public worlds and rooms ─────────────────────────────────────────────────

  private explore(path: string, context: ExploreRequestContext): Promise<unknown> {
    return this.request(`${API}${path}`, context)
  }

  async getExploreCandidates(context: ExploreRequestContext): Promise<ExploreWorldEvidence[]> {
    const path = `/worlds/active?n=${EXPLORE_CANDIDATES_MAX}`
    const worlds = listIn(await this.explore(path, context))
    return parseVrcExploreCandidates(worlds.slice(0, EXPLORE_CANDIDATES_MAX))
  }

  async getExploreWorld(
    worldId: string,
    context: ExploreRequestContext
  ): Promise<ExploreWorldDetail> {
    const world = record(await this.explore(`/worlds/${this.checked(isWorldId, worldId)}`, context))
    const rooms = listIn(world?.instances)
    const shown = { ...world, instances: rooms.slice(0, EXPLORE_ROOMS_MAX) }
    const detail = parseVrcExploreWorld(shown, worldId)
    if (!detail) throw new PlatformDataError('Unreadable VRChat world')
    if (rooms.length <= EXPLORE_ROOMS_MAX) return detail
    return {
      ...detail,
      world: {
        ...detail.world,
        visibleRoomCount: { state: 'partial', value: null, source: 'visible-rooms' }
      },
      roomsComplete: false
    }
  }

  async getExploreRoom(
    { worldId, instanceId }: { worldId: string; instanceId: string },
    context: ExploreRequestContext
  ): Promise<ExploreRoomEvidence> {
    const world = this.checked(isWorldId, worldId)
    if (parseVrcExplorePublicAccess(instanceId) === null) {
      throw new PlatformDataError('Not a public VRChat room')
    }
    const names = await this.roomOptions(context.priority)
    const path = `/worlds/${world}/${encodeURIComponent(instanceId)}`
    const room = record(await this.explore(path, context))
    const evidence = parseVrcExploreRoom(room, worldId, instanceId)
    if (!room || !evidence) throw new PlatformDataError('Unreadable VRChat room')
    const { category, vibes } = instanceLabels(room, names)
    return { ...evidence, instanceCategory: category, instanceVibes: vibes }
  }

  /**
   * What a room's category and vibes are called; none are shown while VRChat
   * does not say. One read for every room that waits, so it is not one of the
   * reads Explore counts, and goes on when one of them is closed.
   */
  private roomOptions(priority: RequestPriority): Promise<InstanceOptions> {
    const { options } = this
    if (options && performance.now() < options.until) return Promise.resolve(options.names)
    return this.optionReads.shared('all', async () => {
      const signal = this.lease()
      let names: InstanceOptions = new Map()
      let freshMs = ROOM_OPTIONS_RETRY_MS
      try {
        const url = `${API}/instanceOptions`
        names = parseInstanceOptions(await this.request(url, { signal, priority }))
        freshMs = ROOM_OPTIONS_MS
      } catch (error) {
        if (isAboutAsking(error)) throw error
      }
      this.options = { names, until: performance.now() + freshMs }
      return names
    })
  }

  // ── The user's own avatars, profile and home ────────────────────────────────

  async getOwnAvatars(lease: AbortSignal): Promise<ReadList<AvatarItem>> {
    const max = AVATAR_LIBRARY_MAX_ITEMS
    const query = { user: 'me', releaseStatus: 'all', sort: 'updated', order: 'descending' }
    const entries = await this.readPages('/avatars', query, max, { signal: lease })
    const { items, complete } = readList(entries, parseVrcAvatar, (avatar) => avatar.avatarId, max)
    return { items, complete: complete && entries.length < max }
  }

  async getCurrentAvatar(lease: AbortSignal): Promise<AvatarItem> {
    const url = `${API}/users/${this.me}/avatar`
    return theAvatar(await this.request(url, { signal: lease }))
  }

  async getAvatarDetails(avatarId: string, lease: AbortSignal): Promise<AvatarItem> {
    const url = `${API}/avatars/${this.checked(isAvatarId, avatarId)}`
    const avatar = theAvatar(await this.request(url, { signal: lease }))
    if (avatar.avatarId !== avatarId) throw new PlatformDataError('Not the avatar VRX asked for')
    return avatar
  }

  async switchAvatar(avatarId: string, lease: AbortSignal): Promise<void> {
    const url = `${API}/avatars/${this.checked(isAvatarId, avatarId)}/select`
    await this.request(url, { signal: lease, method: 'PUT' })
  }

  async getOwnProfile(lease: AbortSignal): Promise<OwnProfile> {
    const { me } = this
    let asOf: number | undefined
    const begun = (): void => {
      asOf = this.wiring.ownStatusTicket()
    }
    const url = `${API}/profile/${me}?asSelf=true`
    const profile = parseVrcOwnProfile(await this.request(url, { signal: lease, begun }), me)
    if (profile.status !== null) this.wiring.onOwnStatus(profile.status, asOf)
    return profile
  }

  /** The bio is part of the profile, the rest of the user: one write for each that changed. */
  async saveOwnProfile(changes: OwnProfileChanges, lease: AbortSignal): Promise<void> {
    const { me } = this
    const body = vrcOwnUserBody(changes)
    if (body) {
      await this.request(`${API}/users/${me}`, { signal: lease, method: 'PUT', body })
      if (changes.status) this.wiring.onOwnStatus(changes.status)
    }
    if (changes.bio !== undefined) {
      const bio = { bio: changes.bio }
      await this.request(`${API}/profile/${me}`, { signal: lease, method: 'PUT', body: bio })
    }
  }

  async setHomeWorld(worldId: string, lease: AbortSignal): Promise<void> {
    const body = { homeLocation: this.checked(isWorldId, worldId) }
    await this.request(`${API}/users/${this.me}`, { signal: lease, method: 'PUT', body })
  }

  // ── The user's own ratings, favorites and notes ─────────────────────────────

  getWorldRating(worldId: string, lease: AbortSignal): Promise<WorldRating> {
    return this.rating(worldId, { signal: lease })
  }

  setWorldRating(
    worldId: string,
    value: WorldRatingValue,
    lease: AbortSignal
  ): Promise<WorldRating> {
    return this.rating(worldId, { signal: lease, method: 'PUT', body: { value } })
  }

  deleteWorldRating(worldId: string, lease: AbortSignal): Promise<WorldRating> {
    return this.rating(worldId, { signal: lease, method: 'DELETE' })
  }

  private async rating(worldId: string, options: RequestOptions): Promise<WorldRating> {
    const url = `${API}/worlds/${this.checked(isWorldId, worldId)}/rating`
    return parseWorldRating(await this.request(url, options))
  }

  async readGameFavorites(
    lease: AbortSignal,
    priority: RequestPriority = 'background'
  ): Promise<GameFavoritesRead> {
    const options = { signal: lease, priority }
    const limits = await this.request(`${API}/auth/user/favoritelimits`, options)
    const own = await this.request(`${API}/favorite/groups?n=50&offset=0`, options)
    const groups = parseVrcFavoriteGroups(limits, own)
    const ofFriends = { type: 'friend' }
    const friends = await this.readPages(
      '/favorites',
      ofFriends,
      GAME_FAVORITE_FRIENDS_MAX,
      options
    )
    const worlds = await this.readPages('/worlds/favorites', {}, GAME_FAVORITE_WORLDS_MAX, options)
    return {
      oneGroupPerItem: true,
      groups,
      friends: parseVrcFriendFavorites(friends),
      worlds: parseVrcWorldFavorites(worlds, groups.world),
      worldEvidence: parseVrcExploreCandidates(worlds)
    }
  }

  async writeGameFavorite(
    { kind, id, group, on, current }: GameFavoriteChange,
    lease: AbortSignal
  ): Promise<GameFavoriteMembership[]> {
    const target = parseVrcGroupKey(group.key)
    const isOfKind = (kind === 'friend') === (target?.type === 'friend')
    if (!target || !isOfKind || !isGameFavoriteId('vrchat', kind, id)) {
      throw new PlatformDataError('Not a VRChat favorite')
    }
    const others = current.filter(({ key }) => key !== group.key)
    if (on) {
      const body = { type: target.type, favoriteId: id, tags: [target.name] }
      const reply = await this.request(`${API}/favorites`, { signal: lease, method: 'POST', body })
      return [...others, { key: group.key, entryId: parseVrcAddedFavorite(reply, id) }]
    }
    // VRChat takes its own id for the favorite, or that of the friend or world.
    const entry = current.find(({ key }) => key === group.key)?.entryId ?? id
    await this.request(`${API}/favorites/${entry}`, { signal: lease, method: 'DELETE' })
    return others
  }

  async readAccountNote(userId: string, lease: AbortSignal): Promise<string | null> {
    // Always asked again: a save must see what the account holds now.
    const reply = await this.people.fresh(userId, () => this.readPerson(userId, lease))
    return parseAccountNote(reply, userId)
  }

  async writeAccountNote(userId: string, note: string, lease: AbortSignal): Promise<void> {
    const body = { targetUserId: this.checked(isUserId, userId), note }
    await this.request(`${API}/userNotes`, { signal: lease, method: 'POST', body })
  }
}
