# 4. Platform adapter contract

Part of the [internal API catalog](../INTERNAL-API.md). The code is the source of truth: read the file a row names before relying on it.

Both platforms implement [`IPlatformAdapter`](../../src/main/services/adapters/IPlatformAdapter.ts). `app.ts` creates one `VrcAdapter` and one `CvrAdapter`, keyed by platform, and passes them to IPC registration, Explore and event wiring. The rest of the app speaks `@shared/types` and never touches raw platform APIs. Adapter code stays Electron-free; credential stores, sockets and logging are injected.

## `IPlatformAdapter`

| Symbol | File | Purpose |
| --- | --- | --- |
| `IPlatformAdapter` | [`IPlatformAdapter.ts`](../../src/main/services/adapters/IPlatformAdapter.ts) | Main-only platform contract with a readonly `platform`. Adding a platform means implementing this interface. |
| `getAuthStatus()` | same | → `AuthStatus`. A key saved by an earlier run is shown to the platform once; from then on memory answers. A refused key is dropped (`endedByPlatform`). `needs-2fa` keeps the key, but nobody is signed in until the code was accepted. No usable answer is `error`, and `unreachable` with it when there was none at all or the platform asked VRX to slow down; the key stays. |
| `login(credentials)` | same | → `LoginResult`. Nothing changes before the platform accepts it, so whoever is signed in stays so when it fails. `ok` comes only once the key is saved; otherwise `credential_persistence_failed` with `sessionCleared: true`. VRChat may answer `needs2fa`. ChilloutVR logs in with email and password. |
| `verify2fa(code)` | same | Completes VRChat's second factor. When VRChat took the code but did not say whose session it is, the next call only asks that again. ChilloutVR resolves `{ ok: false, needs2fa: false, error: 'unsupported_2fa' }`. |
| `clearSession()` | same | Explicit logout. Deletes the saved key before clearing memory and throws if that fails, cancels a sign-in that is under way and emits `auth-invalidated`. |
| `getFriends(begun?)` | same | → `FriendRoster`. Calls `begun` as the first request goes out: whatever happened before is in the answer. A read with no usable friend rejects. Skipped records, a page that did not come, or a slow-down after the first page return `partial`. |
| `buildJoinUrl(instance, mode)` | same | Pure URL builder, or `null`. VRChat ignores `mode` (`vrchat://launch?ref=vrchat.com&id=…`). ChilloutVR emits `chilloutvr://instance/join?instanceId=…&startInVR=…`. Rule: callers validate with `isAllowedLaunchUrl` and own the launch. |
| `selfInvite(instanceId)` | same | VRChat takes the full `worldId:instanceId` location, validates it, refuses public instances and posts `/invite/myself/to/<location>`. ChilloutVR rejects. |
| `subscribe(handler)` | same | Live `AdapterEvent` stream → `Unsubscribe`. Each adapter has one live connection, which runs while somebody listens and a session is open. |
| `FriendRoster` | same | `{ friends, completeness }`. |
| `RosterCompleteness`, `Unsubscribe` | same | `'complete' \| 'partial'`; `() => void`. |

Rule (auth results): a failed `LoginResult` that signed out whoever was signed in carries `sessionCleared: true`, and the renderer must set that platform's auth cache to unauthenticated. Only `credential_persistence_failed` does.

Rule (identity): both adapters publish `onIdentity(null)` as soon as the account goes and the account id only after its key is saved; [`AccountBoundary`](../../src/main/accountBoundary.ts) feeds it to `AccountSession`, clears what main holds for that platform and pushes `identity-boundary`. A 401 to a request publishes nothing there: `auth-invalidated` ends only the session, and the status check that follows finds out about the account. A new key for the account that is signed in already publishes the same id again.

Rule (one sign-in at a time): the sign-in started last wins, and an explicit logout cancels one that is under way. A key the platform has not accepted in this run, or that is not saved, serves nothing: `captureLease()` is `null`, and so is the picture cache's cookie.

## Explore capability (`ExploreAdapter`)

| Symbol | File | Purpose |
| --- | --- | --- |
| `ExploreAdapter` | [`ExploreAdapter.ts`](../../src/main/services/adapters/ExploreAdapter.ts) | Narrow main-only discovery capability. It does not extend `IPlatformAdapter`. Both adapters implement it; only `ExploreService` calls it. |
| `getExploreCandidates(context)` | same | One active-worlds request. Parses at most 12 records into `ExploreWorldEvidence[]`. |
| `getExploreWorld(worldId, context)` | same | One world-detail request → `ExploreWorldDetail` (`world`, up to 100 `roomIds`, `roomsComplete`, and `about`: the creator, description, tags and room size parsed from the same response). More rooms than that mark the room count partial. |
| `getExploreRoom(target, context)` | same | One room-detail request → `ExploreRoomEvidence \| null` with `joinEligibility`. A response for another world or room is an error. |
| `ExploreRequestContext` | same | `{ signal, priority, begun }` from `ExploreService`. Each call is one physical request; `begun` is the service's per-minute budget, which throws once Explore has asked enough. |
| `ExploreWorldEvidence`, `ExploreRoomEvidence`, `ExploreWorldDetail` | same | Evidence without renderer references: world evidence omits `worldRef`, room evidence omits `action` and adds `joinEligibility`. Main issues opaque references only after rechecking evidence. |

## Avatar capability (`AvatarLibraryAdapter`)

| Symbol | File | Purpose |
| --- | --- | --- |
| `AvatarLibraryAdapter` | [`AvatarLibraryAdapter.ts`](../../src/main/services/adapters/AvatarLibraryAdapter.ts) | Narrow main-only capability for the Avatars page. It does not extend `IPlatformAdapter`. Both adapters implement it; only `AvatarLibraryService` calls it. |
| `getOwnAvatars(lease)` | same | The user's own uploads → `ReadList<AvatarItem>`, at most `AVATAR_LIBRARY_MAX_ITEMS` (500). VRChat pages 100 at a time and stops at a slow-down; ChilloutVR reads one list and keeps the user's own. |
| `getCurrentAvatar(lease)` | same | The worn avatar, or `null` when the reply names none. An unreadable reply throws. |
| `getAvatarDetails(avatarId, lease)` | same | One avatar → `AvatarItem`. A reply about another one throws. |
| `switchAvatar(avatarId, lease)` | same | One switch request. |
| `AvatarLibraryService` | [`avatarLibraryService.ts`](../../src/main/services/avatarLibraryService.ts) | One session's known ids, details cache, the shared in-flight listing, the switch lock and cooldown. `getCurrent` is the Dashboard's worn-avatar read: that one request, shared while it runs, kept nowhere, and never a switch target. `clearPlatform` runs on every session boundary and `auth-invalidated`. Logs carry only platform and reason. |
| `parseVrcAvatar`, `parseCvr*Avatar*` | [`vrchat/parseAvatars.ts`](../../src/main/services/adapters/vrchat/parseAvatars.ts), [`cvr/parseAvatars.ts`](../../src/main/services/adapters/cvr/parseAvatars.ts) | Turn platform records into `AvatarItem`. Text is trimmed and bounded, image URLs must be `https`, and records without a valid id or name are skipped. |

ChilloutVR REST uses `api.abinteractive.net/1`. Explore discovery uses fixed routes on `api.chilloutvr.net`, the host that also serves the `/users/ws` socket. A 401 during Explore ends the session like one to any other request.

## Home world capability (`HomeWorldAdapter`)

| Symbol | File | Purpose |
| --- | --- | --- |
| `HomeWorldAdapter` | [`HomeWorldAdapter.ts`](../../src/main/services/adapters/HomeWorldAdapter.ts) | Narrow main-only write capability: make one world the signed-in account's home. It does not extend `IPlatformAdapter`. Both adapters implement it; only `HomeWorldService` calls it. |
| `setHomeWorld(worldId, lease)` | same | One request: VRChat `PUT /users/{me}` `{ homeLocation }`, ChilloutVR `GET /worlds/{id}/sethome`. A malformed ID throws before any request. |
| `HomeWorldService` | [`homeWorldService.ts`](../../src/main/services/homeWorldService.ts) | Per-platform lock and cooldown, for as long as one session lasts. Resolves the renderer's reference with `resolveWorld` and logs only platform and reason. `clearPlatform` runs on every session boundary and `auth-invalidated`. |
| `HOME_WORLD_COOLDOWN_MS`, `SetHomeWorldResult` | [`@shared/homeWorld`](../../src/shared/homeWorld.ts) | 5 s spacing and the IPC result. |

## World rating capability (`WorldRatingAdapter`)

| Symbol | File | Purpose |
| --- | --- | --- |
| `WorldRatingAdapter` | [`WorldRatingAdapter.ts`](../../src/main/services/adapters/WorldRatingAdapter.ts) | Narrow main-only capability for the signed-in user's own world rating. It does not extend `IPlatformAdapter`. Only VRChat implements it; only `WorldRatingService` calls it. |
| `getWorldRating(worldId, lease)` | same | `GET /worlds/{worldId}/rating`. A malformed ID throws before any request, here and in the two writes. |
| `setWorldRating(worldId, value, lease)` | same | `PUT /worlds/{worldId}/rating` with `{ value: "like" \| "dislike" }`. |
| `deleteWorldRating(worldId, lease)` | same | `DELETE /worlds/{worldId}/rating`. |
| `parseWorldRating` | [`vrchat/parseWorldRating.ts`](../../src/main/services/adapters/vrchat/parseWorldRating.ts) | Takes only an object whose `value` is `like`, `dislike` or `null`; anything else throws. |
| `WorldRatingService` | [`worldRatingService.ts`](../../src/main/services/worldRatingService.ts) | Resolves the renderer's reference with `resolveWorld`, caches a read for 5 minutes, shares an in-flight read, and fences a write with one-at-a-time and 1 s spacing. A late read cannot overwrite a press. `clearPlatform` runs on every VRChat session boundary and `auth-invalidated`. Logs carry only platform and reason. |
| `WORLD_RATING_CACHE_MS`, `WORLD_RATING_WRITE_SPACING_MS`, `WorldRatingRead`, `SetWorldRatingResult` | [`@shared/worldRating`](../../src/shared/worldRating.ts) | 5 minute reuse, 1 s spacing, and the IPC results. |

## Community capability (`CommunityAdapter`)

| Symbol | File | Purpose |
| --- | --- | --- |
| `CommunityAdapter` | [`CommunityAdapter.ts`](../../src/main/services/adapters/CommunityAdapter.ts) | Narrow main-only read capability for profiles, search, world lists, players online and the user's groups. It never writes and does not extend `IPlatformAdapter`. Both adapters implement it; only `CommunityService` calls it. Each call takes the service's lease. `getProfile` returns `null` only when the platform answers 404; a reply about someone else, or one without what was asked for, throws. `getBlocked` says whether the user blocks someone: VRChat `GET /auth/user/playermoderations` (whole list, as VRCX; one read serves every profile for 5 minutes, until a Block or Unblock from VRX), ChilloutVR `GET /users/{id}` (`isBlocked`). |
| `CommunityService` | [`communityService.ts`](../../src/main/services/communityService.ts) | Per-platform caches (5 min), shared in-flight reads, the search cooldown and the set of people a search listed. Answers only about a friend (`FriendLists.isFriend`) or someone a search listed; `knowsPerson` gives `PersonActionsService` the same rule. `getBlocked` keeps nothing itself; a check that fails for any reason but a sign-out or a slow-down answers `blocked: null`, so the profile's options stay. Adopts search and list worlds through `ExploreService.adoptWorlds`. `clearPlatform` runs on every session boundary and `auth-invalidated`. Logs carry only platform and reason. |
| `parseVrc*` (community), `parseCvr*` (community) | [`vrchat/parseCommunity.ts`](../../src/main/services/adapters/vrchat/parseCommunity.ts), [`cvr/parseCommunity.ts`](../../src/main/services/adapters/cvr/parseCommunity.ts) | Shape and id checks for people, profiles, worlds, groups and player counts. A ChilloutVR group whose `banner` is the all-zero placeholder URL is stored with `bannerUrl: null`. |
| `parseVrcBlockList` | [`vrchat/parseBlocked.ts`](../../src/main/services/adapters/vrchat/parseBlocked.ts) | Everyone with a `block` record in the user's whole moderation list (other types ignored), as a `ReadList`: in a list that is not complete, someone who is not there may still be blocked. |

## Actions on one person (`PersonActionsAdapter`)

| Symbol | File | Purpose |
| --- | --- | --- |
| `PersonActionsAdapter` | [`PersonActionsAdapter.ts`](../../src/main/services/adapters/PersonActionsAdapter.ts) | Narrow main-only capability for everything VRX does about another person: accept, decline, add, unfriend, block and unblock. It does not extend `IPlatformAdapter`, and `CommunityAdapter` stays read-only. Both adapters implement it; only `PersonActionsService` calls it, with its lease. |
| `canAct()` | same | False when an action could not leave now (ChilloutVR socket closed); the service then refuses the press as `not-connected` instead of letting it wait. VRChat is always true. |
| `act(action, target, lease)` | same | Sends one action once. `ActionTarget` is `{ userId, requestId }`; `requestId` is the platform's record of the friend request an Accept or Decline answers. Refuses a malformed ID and the signed-in user before sending. VRChat sends the request `vrcActionRequest` ([`vrchat/actionRequest.ts`](../../src/main/services/adapters/vrchat/actionRequest.ts)) gives, and emits `friend-removed` once an Unfriend went through. ChilloutVR sends one frame on `/users/ws` (`CvrPipeline.send`). |
| `ActionRefusedError` | same | The platform answered 4xx, or the action could not be about that person. |
| `SocketClosedError` | [`errors.ts`](../../src/main/services/adapters/errors.ts) | The ChilloutVR socket is not open, so the action did not leave. It is never queued. |
| `PersonActionsService` | [`personActions.ts`](../../src/main/services/personActions.ts) | One line per platform: `PERSON_ACTION_SPACING_MS` (2 s) after every attempt, at most `PERSON_ACTION_MAX_WAITING` (5) on their way or waiting. A second press of the same action on the same person joins the first. Checks at once and again right before sending: Accept and Decline need an `InboxService.friendRequest`, the others `CommunityService.knowsPerson`, Add friend someone who is no friend and Unfriend someone who is (`FriendLists.isFriend`). Keeps no account data. Logs carry only platform, action and reason. |
| `PERSON_ACTIONS`, `PersonAction`, `PersonActionResult`, `PersonActionFailure` | [`@shared/personActions`](../../src/shared/personActions.ts) | The renderer-safe vocabulary. |

## Account note capability (`AccountNoteAdapter`)

| Symbol | File | Purpose |
| --- | --- | --- |
| `AccountNoteAdapter` | [`AccountNoteAdapter.ts`](../../src/main/services/adapters/AccountNoteAdapter.ts) | Main-only read and write of the user's own note on a friend. Kept apart from the read-only `CommunityAdapter` because it writes. Both adapters implement it; only `AccountNoteService` calls it. A reply without a `note` is unknown (`null`), never empty. |
| `AccountNoteService` | [`accountNotes.ts`](../../src/main/services/accountNotes.ts) | Friend notes. `read` and `save` are VRX's own copy; `sync` keeps it in step with the copy on the account. One sync per friend at a time, writes 2 s apart per platform, never resent. Writes only after reading the account copy in the same call, and only if right before sending the setting is still on, the same account is signed in and the person is still a friend. Never takes an account copy longer than VRX keeps (`FRIEND_NOTE_MAX_LENGTH`, 500): it answers `account-too-long` and leaves that copy on the account. `clearPlatform` runs on every session boundary and `auth-invalidated`. |
| `GameFavoritesAdapter` | [`GameFavoritesAdapter.ts`](../../src/main/services/adapters/GameFavoritesAdapter.ts) | Main-only read and write of the favorite groups in the user's own account. Both adapters implement it; only `GameFavoritesService` calls it. VRChat: `POST /favorites` / `DELETE /favorites/{id}`; ChilloutVR: reads the item's categories, then `POST /categories/assign` with the whole list, and refuses when it cannot read one of them. A read's `friends` is null on ChilloutVR, whose friends' categories come live from the roster (`friendFavoriteGroups`). Reply checks and group keys live beside the interface. |
| `GameFavoritesService` | [`gameFavorites.ts`](../../src/main/services/gameFavorites.ts) | One read per sign-in (default priority, so it runs ahead of background name lookups), a failed read backs off 5 minutes, Refresh after 60 s. Reads and writes of a platform go one at a time, so neither undoes the other. Writes one per press, 2 s apart per platform, never resent; checks the setting, the sign-in, a current friend, VRChat's one-group rule and group caps at once and again right before sending, so a second press for the same item is answered from what the first one changed. Off with Settings → Use my game favorites. `clearPlatform` runs on every session boundary and `auth-invalidated`. `peek(platform)` returns what is already loaded for the signed-in account, or null, and never starts a read (used by the export). |
| `decideAccountNote` etc | [`accountNotes.ts`](../../src/shared/accountNotes.ts) | The pure compare: `in-sync`, `take-account`, `send-local`, `conflict`; VRChat's one-line, 256-character form and look-alike symbols; `fitsVrxNote` for the 500-character VRX cap. |
| `useAccountNote`, `syncAccountNote` | [`useAccountNote.ts`](../../src/renderer/src/hooks/useAccountNote.ts), [`friendNote.ts`](../../src/renderer/src/queries/friendNote.ts) | The window's side: a check after the drawer stays open 0.7 s; a save after each edit VRX saved (`saveNoteToAccount`, called by `useFriendNote`), also one flushed by closing the drawer; taking the account copy on its own only when VRX's copy is unchanged and the user is not typing. What is known about the account copy stays in the query cache, so a call that outlives its drawer still shows when the drawer opens again. A failed call keeps whether the platform asked to slow down, so the line says so. Shown by `AccountNoteStatus`. |

## Own profile capability (`OwnProfileAdapter`)

| Symbol | File | Purpose |
| --- | --- | --- |
| `OwnProfileAdapter` | [`OwnProfileAdapter.ts`](../../src/main/services/adapters/OwnProfileAdapter.ts) | Narrow main-only capability to read and write the signed-in user's own profile. It does not extend `IPlatformAdapter`. Both adapters implement it; only `OwnProfileService` calls it. VRChat reads `GET /profile/{me}?asSelf=true` and writes the bio with `PUT /profile/{me}` and the pronouns and status with `PUT /users/{me}`, each only when it changed; ChilloutVR reads `GET /users/{me}` and writes one multipart `POST /users/self` per changed field. |
| `OwnProfileService` | [`ownProfileService.ts`](../../src/main/services/ownProfileService.ts) | Per-platform state under one session lease: the last read (reused for 30 s), a shared in-flight read, one Save at a time, 5 s after any attempt. Normalizes and checks the renderer's changes and sends only what differs from the last read (reading first after a session renewal). A failed Save drops the last read, so the next open and the next Save read again first. `clearPlatform` runs on every session boundary and `auth-invalidated`. Logs carry only platform and reason, never profile text. |
| `parseVrcOwnProfile`, `vrcOwnUserBody`, `parseCvrOwnProfile` | [`vrchat/parseOwnProfile.ts`](../../src/main/services/adapters/vrchat/parseOwnProfile.ts), [`cvr/parseOwnProfile.ts`](../../src/main/services/adapters/cvr/parseOwnProfile.ts) | The editable fields, only for the signed-in account's id; a non-string text field makes the reply unreadable. VRChat status words map both ways (`active` is Online, `busy` is Do Not Disturb). |

## Requests, errors and reply fields

Rule: every platform HTTP request goes through `AccountAdapter` and the platform's `ApiAdmissionController`. Never call `fetch` for a platform API elsewhere. `app.ts` creates one controller per platform and shares it with that adapter's requests, the VRChat API hops in `AvatarCache`, and the live connection's dial cooldown. Starts are spaced by `API_REQUEST_MIN_INTERVAL_MS` (1 s) plus up to 99 ms of jitter. A request goes out once. After a 429 whatever waits is refused, and so is every new request until the wait is over; only pictures wait it out.

| Symbol | File | Purpose |
| --- | --- | --- |
| `AccountAdapter<Key, Live>` | [`AccountAdapter.ts`](../../src/main/services/adapters/AccountAdapter.ts) | What both adapters are built on: the account's key and where it is saved, one sign-in at a time, the session and its lease, requests, and the live connection. A platform adds how a sign-in is asked for (`ask`), its headers, and its live connection. |
| `request(url, options)` | same | One request with the key → the JSON of the answer, or `undefined` for an empty one. Options: `signal`, `method`, `body` (a form as it is, anything else as JSON), `priority`, `begun` (called as it goes out) and `isAutomatic`. Waits its turn, 15 s for an answer, never follows a redirect. Always ends with a check of `signal`, so nothing comes back for a session that is over. A 401 ends the session. |
| The pause | same | After three failures in a row, nothing is asked for 60 s (`RequestsPausedError`), also what waited its turn already. Only what VRX asks for again and again on its own counts (`isAutomatic`: the friends list), and every 401, so a session that is refused each time comes to rest. A 403 never counts. Sign-ins and status checks know no pause; a sign-in that is accepted, or any request that succeeds, ends it. |
| `checked(isId, id)` | same | The last check of an ID before it goes into a request: anything but an ID of that platform throws and nothing is sent. |
| `CredentialStore`, `AccountWiring`, `USER_AGENT` | same | Where the key is kept (`credentials.ts`), `log` and `onIdentity`, and how VRX names itself in every request. |
| `ApiAdmissionController` | [`ApiAdmissionController.ts`](../../src/main/services/adapters/ApiAdmissionController.ts) | The per-platform start queue. It holds no credentials and does no I/O. |
| `acquire(options)` | same | Waits for a start slot: first `interactive`, then `default`, then `background`. Rejects with `RequestCancelledError` on abort, and with `RateLimitError` when the queue is full or, for `rejectOnCooldown` work, in a cooldown. |
| `rateLimited(retryAfter)` | same | Records a 429. Honors `Retry-After` (seconds or HTTP date) or falls back to 1 s doubling up to 30 s, adds jitter, extends the shared cooldown and rejects queued `rejectOnCooldown` waiters. |
| `succeeded`, `cooldownRemainingMs`, `throwIfCoolingDown`, `pendingCount`, `rateLimitRevision` | same | Reset fallback backoff after a success outside a cooldown, and read state. `rateLimitRevision` changes on every 429 so a batch can detect a revoked permit. |
| `RequestPriority`, `AdmissionOptions`, `AdmissionClock` | same | `'default' \| 'interactive' \| 'background'`; per-call `priority`, `signal`, `rejectOnCooldown`; injectable clock, sleep, random, spacing and queue size. The clock only moves forward, so a computer clock set back holds nothing up. |
| `API_MAX_PENDING_ADMISSIONS`, `MAX_ADMISSION_SLEEP_MS`, `retryAfterDelayMs` | same | Queue cap of 256, with 16 places reserved for `interactive` work. Sleep clamp below Node's timer overflow. Strict `Retry-After` parser that returns `null` for malformed or overflowing values. |
| `LeasedAdapter`, `captureLease()` | [`IPlatformAdapter.ts`](../../src/main/services/adapters/IPlatformAdapter.ts) | What the capabilities above share: `platform`, and the open session as a signal that fires the moment it ends, or `null` while nobody is signed in. The calling service takes the lease first and passes it to each request. |
| `Lookups<T>` | [`Lookups.ts`](../../src/main/services/adapters/Lookups.ts) | What VRX looks up by ID in the background to show beside something it has: VRChat's world and group names, ChilloutVR's instances. `want(ids)` asks for those without a fresh answer, the newest first and four at once; `known(id)` is the last answer, to show, also past its time; `peek(id)` only a fresh one. No answer counts for a minute (`NO_ANSWER_MS`); a pause or a sign-out is no answer about the ID, so it is asked for again. At most `LOOKUPS_MAX` (512) answers, the oldest goes first. |
| `SharedReads` | [`SharedReads.ts`](../../src/main/services/adapters/SharedReads.ts) | One answer for everyone who asks for the same thing within a set time: a read still out is joined, a recent answer reused. `fresh` always reads anew. A failed read is never kept, and `clear` forgets one that is still out. Used by both adapters for a person's record (30 s: the full profile, the note check, ChilloutVR's block check), by VRChat for the list of blocked people (5 min), and by `CommunityService`. |
| `record`, `recordOf`, `listIn`, `text`, `ownText`, `cleanText`, `wholeNumber`, `imageUrl`, `isoDate`, `readList` | [`replyFields.ts`](../../src/main/services/adapters/replyFields.ts) | How both platforms' parsers read a field: `null` for anything VRX cannot use. `recordOf` and `listIn` throw when a reply is not about what was asked for, or holds no list. `readList` gives a `ReadList<T>` `{ items, complete }`: each thing once, at most as many as asked for, and `complete: false` when an entry could not be read or there were more. |
| `Sessions` / `Session` | [`sessions.ts`](../../src/main/services/sessions.ts) | One sign-in as a service sees it: `{ adapter, lease }` and what the service remembers. `open(adapter)` gives the session signed in now, with an empty memory after a new sign-in, or `null` when signed out. `clear` is every service's `clearPlatform`. |
| `WriteLine`, `WriteGate`, `Turns` | [`writePacing.ts`](../../src/main/services/writePacing.ts) | How fast VRX writes to the user's own accounts; each write follows a press, goes out once, and a failed one counts too. `WriteLine` (notes, favorites, actions on one person) lets presses on a platform wait their turn, a set time apart. It asks the caller's `plan` at once, for an answer that needs no request, and again right before it sends, so what changed while a press waited is respected; it rejects once the session is over. `WriteGate` (home world, world rating, avatar, own profile) allows one at a time, then a pause, and the caller refuses an early press. `Turns` runs the tasks of one key in order. |
| `AuthError`, `RateLimitError`, `RequestsPausedError`, `NetworkError`, `HttpStatusError`, `PlatformDataError`, `RequestCancelledError`, `SocketClosedError` | [`errors.ts`](../../src/main/services/adapters/errors.ts) | Why something VRX asked for did not come. `AuthError` is nobody signed in, or a 401 or 403 (`status`). `RateLimitError` is a 429, its cooldown, or a full queue. `NetworkError` is no answer; `HttpStatusError`, a `NetworkError`, any other error status. `PlatformDataError` is a reply VRX cannot use, or an ID it does not send. |
| `commonFailure`, `signInFailure`, `isPause`, `isNotFound`, `isAboutAsking`, `throwIfCancelled` | same | What a caller makes of one. `commonFailure(error)` is the reason every feature gives for the same two failures, `not-authenticated` or `rate-limited`, else `null`; a 403 refuses one request, so it is never `not-authenticated`. `signInFailure(error)` is the code a sign-in reports: `rate_limited`, `http_<status>`, `network_error` or `unexpected_response`. `get-friends` answers `isPause` as `rate_limited`, so the window waits instead of asking again. |

A ChilloutVR 403 is about one thing as a rule (a private instance) and at times about the key, and so is a refused live connection. `CvrAdapter` then asks once per key whether it still counts; only a refusal signs out.

## Adapter implementations and shared building blocks

The adapter classes (`VrcAdapter`, `CvrAdapter`), their parsers and live wiring, the shared `ReconnectingPipeline`, and the credential guards are catalogued in [section 6](6-main-process.md#6-main-process).
