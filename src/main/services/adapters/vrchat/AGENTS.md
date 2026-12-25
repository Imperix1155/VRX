# src/main/services/adapters/vrchat

## Purpose

VRChat-specific parsing, the friends list read, world and group names, launch
URL building, Explore parsing, and the Pipeline client. The rules here also
cover [`../VrcAdapter.ts`](../VrcAdapter.ts), which owns the sign-in, every
request and the published adapter events, on top of
[`../AccountAdapter.ts`](../AccountAdapter.ts).

## Ownership

- `fetchFriends.ts` (the paged friends list), `VrcPipeline.ts` (receive-only
  live events), `VrcNames.ts` (world and group names), the `parse*.ts`
  converters, `actionRequest.ts` (the one request each action on a person
  sends), `instanceOptions.ts`, and `buildJoinUrl.ts`.
- Symbols and the adapter contract: the catalog's
  [adapter contract](../../../../../docs/internal-api/4-adapter-contract.md)
  and [main process](../../../../../docs/internal-api/6-main-process.md)
  sections.

## Local Contracts

- No Electron, storage, UI, or Node process imports. Inject HTTP, socket,
  clock, and logging. `AccountAdapter`, the admission controller, and
  `ReconnectingPipeline` own admission, timeout, the pause after failures, and
  reconnect; do not add a second limiter or a retry.
- Treat every API value as untrusted and read it with `../replyFields.ts`. A
  reply that is not what was asked for throws `PlatformDataError`; a malformed
  record is skipped and marks its list incomplete. A friends list with failed
  pages, skipped records, duplicate rows, or the `MAX_FRIENDS` cap is
  `partial` and never removes absent friends.
- Presence has two axes. `state` comes from the current user's
  `onlineFriends`/`activeFriends`/`offlineFriends`; `status` comes from the
  friend's own field. Keep them separate. Unknown values degrade safely.
- Those three arrays must all be there; explicitly empty ones are valid.
  Missing or malformed ones make the read `partial`, never an invented offline
  baseline.
- A 401 on a request ends the session but keeps the cookie: the status check
  (`getAuthStatus`) finds out whether VRChat wants a code or is done with it.
  Nothing else signs anyone out.
- `parseLocation` returns `null` for sentinels, a missing world or instance
  part, or a world ID without `wrld_`. An unrecognized access tag does not
  reject a location. `parseInstanceType` falls back to `public` for unknown
  non-group tags and to restrictive `group` for unknown group access. Parsing
  never authorizes a join.
- The Pipeline is live state, not a polling replacement. It never sends,
  decodes the double-encoded payload defensively, ignores malformed or unknown
  messages, and adds no heartbeat. `notification` invites, invite requests and
  friend requests become `inbox` events (`parseNotification.ts`); hide,
  response and clear-all remove them; hide and see carry a bare non-JSON ID.
  A 401 to the token request ends the session like any other, once for each
  cookie; a second one, and every other failure, uses the raw cookie.
  Reconnect waits honor the shared 429 cooldown, recheck it after token
  preparation and before dialing, and cancel on stop.
- `VrcNames` belongs to one account: opened when it is signed in, emptied when
  its session ends, and saved only for it. A name stays until its next answer;
  one that failed is not asked for again for a minute. A pause, a sign-out or a
  cancelled request says nothing about a world, so it is asked for again.
  Names never hold up or fail a friends list; they follow as events.
- `buildJoinUrl` emits `vrchat://launch?ref=vrchat.com&id=<world>:<instance>`
  from main-owned instance data and returns `null` for a non-`wrld_` world or
  empty instance. The URI carries no desktop/VR mode. Final
  `isAllowedLaunchUrl` validation and `shell.openExternal` stay in IPC.
- `parseExplore.ts` returns public evidence only: no references, actions,
  URLs or raw responses. A room may keep a clipped `displayName`,
  `description` and BCP-47 `dominantLanguage`. Category and vibe ids
  map to names; raw ids stay out.
- `parseAvatars.ts` reads only the fields the Avatars page shows; a record
  without an `avtr_` ID or a name is skipped, and image URLs must be `https`.
- `parseBlocked.ts` lists whom a player-moderation list `block`s.
- `parseCommunity.ts` reads only the profile, world, group and count fields
  VRX shows. Hidden badges stay hidden.

## Work Guidance

- Record changed vendor shapes or certainty in
  [`docs/api-volatility.md`](../../../../../docs/api-volatility.md). Do not
  widen a parser because a value looks plausible; keep the safe degraded result
  until the format is known.
- Keep friends list reads, Pipeline presence, and names separate. Never add
  per-friend polling.

## Verification

- Follow the root gate. Run the affected parser and Pipeline tests and
  `VrcAdapter*.test.ts`, which drive the real adapter against a fake internet
  (`../__testutils__/accountKit.ts`).
- Cover malformed and unknown data, partial pages, presence-axis independence,
  location rejection, a session that ends meanwhile, and strict URL
  construction when those paths change.
- Confirm no Electron imports, launches, polling or raw payloads.

## Child DOX Index

No child contracts. This directory is one VRChat integration boundary.
