# Multi-account architecture

This note describes how VRX tracks accounts today and the rules that keep one
account's data away from another. The binding rules for main-process code are
in [`src/main/AGENTS.md`](../../src/main/AGENTS.md); this page explains the
model behind them. Request cancellation and platform etiquette are in
[API policy](../api-policy.md).

## The model

- VRX holds **one signed-in account per platform**. VRChat and ChilloutVR are
  signed in and live at the same time, independently.
- An account's identity is its **canonical platform user id**. There is no
  separate local account id.
- `accountKey(platform, platformAccountId)` in
  [`accountSession.ts`](../../src/main/services/accountSession.ts) is the only
  key derivation: `` `${platform}:${platformAccountId}` ``. Ids must match
  `[A-Za-z0-9_-]` and be at most 128 characters, or the call throws.
- Main owns identity. The renderer may echo an account id back for comparison,
  but main never takes one as input; it qualifies every account-scoped read and
  write itself.
- There is no account switcher. To use another account, the user signs out and
  signs in again on that platform's card in **Settings → Accounts**.

## Account identity and epochs

`AccountSession` keeps, per platform, the current identity and a monotonic
**epoch**. Every real identity change, including a change to "none", increases
the epoch. Setting the same identity again changes nothing.

`resolve(platform)` returns `{ platformAccountId, epoch }` while an account is
signed in, validated and saved, and `null` otherwise. `sameRevision` compares
two of them.

## Session and account boundaries

Two things can end, and main forgets different things for each:

- A **session** ends when the platform turns it away, a new sign-in replaces it,
  or the user signs out. The adapter advances its session generation, aborts its
  session signal, clears per-session caches and stops its socket.
- An **account** goes when nobody is signed in any more, another sign-in took
  over, or VRChat asks for the second factor again.

Each adapter has one callback for the account, `onIdentity`:

- `null` as soon as the account goes, after the adapter dropped what it held.
- The user id only after sign-in, two-factor verification, or restore validation
  has succeeded **and** the credential has been saved. It is said again each time
  the same session is confirmed.

It is never called while the adapter is made: a stored session names nobody until
its platform has confirmed it.

[`AccountBoundary`](../../src/main/accountBoundary.ts) turns that callback and the
`auth-invalidated` event into what main forgets. `app.ts` gives it two lists:

| List           | Holds                                                                                                                             | Forgotten                                        |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `sessionParts` | What was read or is being done through a session: friend locations, Explore, avatars, profiles, favorites, notes, pending actions | On `auth-invalidated`, and when the account goes |
| `accountParts` | What stays for as long as the account is signed in: alerts, the inbox, the Activity list, friend and room history in memory       | Only when the account goes                       |

When the account goes, `AccountSession` answers `null` first, then both lists are
cleared with `clearPlatform`, then every window gets `identity-boundary`. When an
account is signed in, its saved activity comes back into the list.

A VRChat data-path 401 ends only the session. The same account may just need its
second factor again, so the identity and its epoch stay, and `auth-invalidated`
quarantines the renderer instead of an `identity-boundary`.

ChilloutVR confirms a data-path 403 by signing in again, and may get a new access
key for the same account. The adapter fences its requests, but nobody else needs
to know: main hears the same user id again and forgets nothing.

In the renderer, `useLiveFriendEvents` handles `identity-boundary` for that
platform only. It drops buffered live state, cancels and removes friend-note
queries, cancels the friends query, sets it to `[]` so mounted views clear at
once, invalidates it to load the new roster, and persists the cleared cache
synchronously.

## Stale-write fencing

Async work can finish after the account it belongs to is gone. Each layer
checks ownership at the point of the write:

| Layer                | Fence                                                                                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Network requests     | A request lease bound to the adapter's session generation, checked before admission, after admission, and after the response |
| `SocialStore.update` | `{ platformAccountId, epoch }` must equal the current `resolve()` result, or the answer is `stale`                           |
| Friend notes IPC     | `get-friend-note` returns `{ platformAccountId, epoch }`; `set-friend-note` must echo it, or the result is `stale`           |
| Alert picks IPC      | `get-alert-picks` returns the same revision; `set-alert-pick` must echo it, or the result is `stale`                         |
| Favorites IPC        | `get-favorite-*` and `get-game-favorites` return the same revision; every `set-*favorite*` must echo it, or it is `stale`    |
| Note sync IPC        | `sync-friend-note` carries the revision; a changed account or epoch answers `stale` and nothing is sent                      |
| Linked profiles IPC  | A lease that rotates whenever either platform's resolution changes, plus a per-profile revision on every change              |
| `ExploreService`     | Per-platform state tied to `accountKey` and epoch; work from an older state is cancelled and discarded                       |

## What is stored, and where

All files live under `app.getPath('userData')`.

| File               | Owner                                                                | Scope                                               |
| ------------------ | -------------------------------------------------------------------- | --------------------------------------------------- |
| `social.json`      | [`SocialStore`](../../src/main/services/socialStore.ts)              | Keyed by `accountKey`                               |
| `link-graph.json`  | [`LinkGraphStore`](../../src/main/services/linkGraphStore.ts)        | Installation-wide, account-qualified members        |
| `credentials.json` | [`credentials.ts`](../../src/main/services/credentials.ts)           | One slot per platform, not per account              |
| `settings.json`    | [`settings.ts`](../../src/main/services/settings.ts)                 | Global                                              |
| `history.sqlite3`  | [`historyDatabase.ts`](../../src/main/services/historyDatabase.ts)   | Every row keyed by `accountKey`                     |
| `image-cache/`     | [`imageDiskStore.ts`](../../src/main/services/imageDiskStore.ts)     | Installation-wide, VRChat API-host pictures         |
| `vrchat-metadata/` | [`vrcMetadataStore.ts`](../../src/main/services/vrcMetadataStore.ts) | One file per VRChat account (world and group names) |

An explicit VRChat sign-out deletes both folders' contents. A session boundary
without a sign-out leaves them; the adapter seeds names only for the account
that owns the file.

The renderer's friends cache is in `localStorage` (`vrx-query-cache`), keyed by
platform only. It is kept correct by the identity-boundary clear above and
expires after 24 hours.

### Social store

`social.json` (format version 1) holds small, bounded overlays per account.
Each namespace is saved as `{ schemaVersion, platform, platformAccountId, data }`
and its data validated by a bounded Zod schema.

| Namespace            | Bound                                        | Used today |
| -------------------- | -------------------------------------------- | ---------- |
| `notes`              | 5,000 friends, 10,000 characters each        | Yes        |
| `noteSync`           | 5,000 friends, 10,000 characters each        | Yes        |
| `favorites`          | 5,000 friends                                | Yes        |
| `favoriteWorlds`     | 100 worlds (name, picture address, added at) | Yes        |
| `socialPrefs`        | Followed friend ids                          | Yes        |
| `perFriendOptOuts`   | 5,000 friends                                | Yes        |
| `doNotDisturbBypass` | 5,000 friends                                | Yes        |

Friend notes, note sync, favorites and alert picks are wired. The notes IPC
limits a note to 500 characters. `noteSync` holds the last note text VRX and
the account both agreed on, so a later change on either side can be told
apart from one on both (then the user picks). `favorites` and
`favoriteWorlds` are VRX's own stars; favorites saved to the platform account
(VRChat favorite groups, ChilloutVR categories) live in the account and are
held only in memory by `GameFavoritesService`. Alert picks live in
`socialPrefs.followedFriendIds`. `perFriendOptOuts` holds the alert types a
friend turned off (a missing friend still has every type on). `doNotDisturbBypass`
holds the friends whose enabled alerts still go out during Do not disturb.
A namespace that fails validation reads as empty.

A file this build cannot read (damaged JSON or the wrong shape) is renamed to
`social.corrupt-<time>.json`, never deleted, and the store starts empty, as
`settings.json` does. A file written by a newer build, or one that could not
be read at all, stays untouched, and reading or changing it fails until it can
be read. `link-graph.json` follows the same rule.

### Linked profiles

`link-graph.json` (format version 2) is shared by the whole installation, not
keyed by account. Each profile links exactly one VRChat friend and one
ChilloutVR friend. Each member is `{ platform, platformAccountId, friendId }`,
so a link always records which of the user's accounts owns that friend. A
member belongs to at most one profile, and the file holds at most 5,000
profiles.

- `get-linked-profiles` returns only profiles with at least one member owned by
  a currently signed-in account.
- A new link requires both platforms to be signed in. Main fills in each
  member's `platformAccountId`.
- A profile's shared note (500 characters) belongs to the profile. It is
  separate from the per-account friend notes in `social.json`.

### Credentials

`credentials.json` has one slot per platform: `vrchat:primary` and
`chilloutvr:primary`. Signing in with a different account replaces that slot.

- `saveCredential` writes a non-secret invalidation marker before any step that
  can fail, then the new ciphertext. A failed save can never restore the old
  account.
- An explicit ChilloutVR sign-out writes a signed-out marker (older builds read
  it to skip their startup import). A VRChat sign-out deletes the slot. An
  imported sign-in replaces the slot only after the adapter validates its
  owner, like a password login.
- Before a VRChat replacement account's two-factor prompt is shown, the old
  slot is deleted. A failed delete fails the sign-in.
- **No owner is stored.** The adapter learns the owner from the platform during
  sign-in or restore validation and saves the credential before it publishes
  identity. A restored session is validated and saved again before
  authenticated REST or the socket can use it, and on VRChat before API-host
  images can.
- The old credential-owner sidecar (`credential-owners.json`) was write-only
  and has been removed. `removeLegacyCredentialOwnerStore` deletes any leftover
  file at startup.

### Saved history

`history.sqlite3` (schema version 2, SQLite) holds the Activity list, the
friends list history and the instance log.

- Every row carries the `accountKey` it was saved under. Main resolves the
  signed-in account at the moment of each read or write, so an account only
  ever sees its own rows and a second account on the same platform starts
  with an empty history.
- A session boundary drops the outgoing account's history from memory and
  ends the room it was in; the saved rows stay and come back when that
  account signs in again.
- A damaged file is renamed to `history.corrupt-<time>.sqlite3`, never
  deleted, and a new file starts. A file written by a newer build is left
  untouched and the session keeps history in memory only.
- **Keep activity for** removes rows by age for every account. "Until VRX
  closes" and turning the Activity page off delete every account's rows.
- A backup (Activity → Kept → Back up) is a copy of the whole file, every
  account included. Restoring replaces every account's rows.

### Settings

Every setting is global, including the notification toggles. Signing in with
another account does not change settings.

## Not built

- An account switcher, saved accounts per platform, or an add-account flow.
- Per-account credential slots.
- Per-account settings. `socialPrefs.followedFriendIds` (alert picks),
  `perFriendOptOuts` and `doNotDisturbBypass` are the per-friend alert choices.
- Tags for friends.
- Account removal, data wipe, and a recovery path for an unreadable store.

## Rules for contributors

- Key account-scoped data with `accountKey()`. Never key it by display name or
  by credential slot.
- Every write of account-scoped data carries the epoch captured when the data
  was read, and the store compares it with `AccountSession` before writing.
- Publish `null` as soon as an account goes, and a new identity only after its
  credential is saved.
- Never accept an account id from the renderer. Main qualifies the account.
- A new service that holds something about an account has `clearPlatform` and
  stands in one of `AccountBoundary`'s two lists (`index.test.ts` checks). If it
  has renderer state, the `identity-boundary` handler clears that.
- A new persisted store needs a bounded schema and a format version. It must
  refuse to overwrite a newer format or a file it failed to load, and update
  memory only after the write succeeds.
- Sign-out and session loss keep social data and linked profiles. Only an
  explicit, future wipe may delete them.
- Keep user-authored data in its own store and IPC, never on `Friend`.
- If offline credential ownership is ever needed, store the owner inside the
  same credential record in one write. Do not add a separate owner file.
