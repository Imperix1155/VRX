# src/main/services/adapters/cvr

## Purpose

ChilloutVR parsing, launch URLs, Explore parsing, and the `/users/ws` pipeline,
kept pure and dependency-injected. The rules here also cover
[`../CvrAdapter.ts`](../CvrAdapter.ts), which owns the sign-in, every request
and the published adapter events, on top of
[`../AccountAdapter.ts`](../AccountAdapter.ts).

## Ownership

- `CvrPipeline.ts` (`/users/ws`), `parseFriends.ts` (the flat `/friends`
  list), `parseInstance.ts`, `parseCvrPrivacy.ts`, `buildCvrJoinUrl.ts`,
  `parseExplore.ts`, `parseAvatars.ts` (own uploads only: `authorGuid` or the
  `avtrmine` category), `parseCommunity.ts` (people, profiles, search, worlds,
  groups, player count), `parseFavorites.ts`, `parseInbox.ts`, and
  `parseOwnProfile.ts` (own bio and pronouns; the write is one multipart
  `POST /users/self` per field).
- Symbols and the adapter contract: the catalog's
  [adapter contract](../../../../../docs/internal-api/4-adapter-contract.md)
  and [main process](../../../../../docs/internal-api/6-main-process.md)
  sections.

## Local Contracts

- No Electron, storage, UI, or Node process imports. Inject network, clock,
  socket, and logger. The shared base classes own admission, the pause after
  failures, and reconnect; these modules may choose request priority only.
- Read values with `../replyFields.ts`. A reply that is not what was asked for
  throws `PlatformDataError`; a malformed record is skipped and marks its list
  incomplete.
- One `/friends` request per friends list read; never poll a friend. Every REST
  friend starts offline with no instance; the pipeline supplies presence.
  Nothing readable at all throws.
- User IDs from REST and the pipeline are lower-cased, so presence matches
  friends list rows. Only the signed-in account's own ID stays as it was sent:
  what VRX saved for the account goes by it.
- `parseCvrPrivacy` accepts numeric `InstancePrivacy` 0–7 and the matching
  case-insensitive names; each number and its names share one access object.
  Unknown values map to the most restrictive `owner-must-invite` with
  `opennessUnknown`.
- Pipeline auth rides on the upgrade headers and is never logged. Accept both
  envelope and entry casings. Ignore malformed or unrelated messages; a
  malformed instance becomes `null` without dropping its friend.
- `ONLINE_FRIENDS` sends a full online set on connect, then deltas. Merge
  deltas into the running set (`isOnline: false` evicts) and always emit the
  complete merged `presence-snapshot`. A reconnect clears the set. A malformed
  full-set entry with a readable ID keeps only its earlier online state, never
  its old instance. A full set that is no list, or has no usable entry, is
  never authoritative; it triggers at most `MAX_UNUSABLE_FULL_SET_RESYNCS`
  reconnects.
- `FRIEND_LIST_UPDATED` maps to the trigger-only `roster-changed`.
  `INVITES`, `REQUEST_INVITES` and `FRIEND_REQUESTS` become add-only `inbox`
  events through `parseInbox.ts` (🟡 shapes unconfirmed live; read both
  casings, cap records per frame, skip bad records). Other notification types
  stay unrouted. No application keepalive. Reconnect waits
  honor the shared 429 cooldown and cancel on stop.
- The socket sends the actions on one person (`CvrPipeline.send`), each for one
  press. They drop, never queue, unless the socket is open, and go only on the
  lease's own account socket. Adding another is a social action under the root
  etiquette rules: no mass or automated actions.
- A 401 on a request ends the session but keeps the key: the status check
  (`getAuthStatus`) shows it to ChilloutVR once more and settles it. A 403 on a
  request, or a refused socket, says little: the adapter asks once per key
  whether it still counts, and only a refusal signs out. A key ChilloutVR
  rotated meanwhile is saved and taken over at once, without a word to the
  window. No answer keeps the session.
- An instance's details (`GET /instances/{id}`) come after the snapshot that
  names it, a few at a time, and stay for `INSTANCE_CACHE_TTL_MS`; one that
  failed is not asked for again for a minute. What the pipeline says about who
  may enter wins over them, with any `opennessUnknown`.
- Resolved `world.id` is the world identity. The hot-instance key stays the
  globally unique instance ID, never a world ID.
- `buildCvrJoinUrl` takes only what `isCvrInstanceId` accepts and returns
  `null` otherwise; the mode sets `startInVR`. Browser launch stays in IPC.
- `parseExplore.ts` emits only qualifying, internally consistent candidates
  and issues no references, actions, URLs, or raw vendor objects.

## Work Guidance

- Treat vendor formats as volatile. Record new shapes or changed certainty in
  [`docs/api-volatility.md`](../../../../../docs/api-volatility.md) before
  broadening accepted values.
- Missing or malformed details and unavailable rooms never take a friend off
  the list or stop the pipeline.

## Verification

- Follow the root gate. Run the affected parser and pipeline tests and
  `CvrAdapter*.test.ts`, which drive the real adapter against a fake internet
  (`../__testutils__/accountKit.ts`), covering malformed records, casing,
  unknown privacy, full-set plus delta merging, reconnect clearing, a refused
  or rotated key, and join URL rejection as relevant.
- Confirm no per-friend polling, Electron imports, or browser launches.

## Child DOX Index

No child contracts. This directory is one ChilloutVR integration boundary.
