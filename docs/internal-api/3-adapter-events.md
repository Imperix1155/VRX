# 3. Live adapter events (`AdapterEvent`)

Part of the [internal API catalog](../INTERNAL-API.md). The code is the source of truth: read the file a row names before relying on it.

[`AdapterEvent`](../../src/shared/types.ts) is the normalized live vocabulary. Each platform maps its WebSocket wire into these events; the renderer never sees raw platform objects. Presence comes only from this stream (VRChat Pipeline and ChilloutVR `/users/ws`), never from polling.

Main fan-out: [`wireAdapterEvents`](../../src/main/adapterWiring.ts) subscribes to both adapters and hands every event to `InboxService.consume`, then to `FriendLists`, which puts it on the friends list, and `FriendMoves`, which works out from the list before and after it what friends did. With that it goes, in the order [`app.ts`](../../src/main/app.ts) lists them, to `AppStatusService`, `FriendAlerts`, `History`'s `ActivityFeed`, `FriendLog` and `CvrInstanceWatch`, `rosterCatchUp`, `AccountBoundary` (which forgets what the session read on `auth-invalidated`) and last the windows (`friend-event`). `inbox` events go only to `InboxService` and are never broadcast, so `FriendEvent` is built from `BroadcastAdapterEvent`. Each consumer is isolated, so one throwing consumer cannot block the rest. Main and the windows put an event on a list with the same [`applyFriendEvent`](../../src/shared/friendsList.ts); the window's hook is [`useLiveFriendEvents`](../../src/renderer/src/hooks/useLiveFriendEvents.ts).

| Event and payload | Produced by | Effect |
| --- | --- | --- |
| `friend-presence` `{ friend }` | VRChat `friend-online` and `friend-location` (in game), `friend-active` (online, not in game). | Puts the friend on the list, or in place of their row. May raise alerts. |
| `friend-offline` `{ platformUserId }` | VRChat `friend-offline`. The wire carries no user object. | Sets the friend offline and clears `status`, `statusDescription` and `instance`; profile fields stay. Unknown ids are ignored. |
| `friend-updated` `{ friend }` | VRChat `friend-update`. | Changes profile fields only; presence and instance stay. An unknown friend is not inserted. `FriendMoves` counts the friend toward a hot instance, or stops, by the new status. |
| `friend-added` `{ friend }` | VRChat `friend-add`. State comes from the payload's own user state, defaulting to `active`. | Puts the friend on the list, or in place of their row. |
| `friend-removed` `{ platformUserId }` | VRChat `friend-delete`, and once VRChat took an Unfriend from VRX. | Removes the friend. |
| `world-metadata` `{ worldId, worldName, thumbnailUrl }` | VRChat background world lookups after a roster read and for live friend events in an instance, fenced to the current session. | Changes the name and picture only where a friend's `instance.worldId` is that world. Adds nobody and touches no presence, so it is no news to `FriendMoves`. |
| `group-metadata` `{ groupId, groupName, groupImageUrl }` | VRChat background group lookups, same triggers and fencing as worlds. | Changes the group's name and picture only where a friend's `instance.groupId` is that group. No news to `FriendMoves` either. |
| `presence-snapshot` `{ entries }` | ChilloutVR `ONLINE_FRIENDS`. The pipeline merges deltas into the full online set; `CvrAdapter` re-emits an enriched snapshot when instance lookups resolve. | Sets presence and instance by id; every other friend of that platform goes offline. `FriendLists` keeps the latest one while the connection lasts and puts it on every list that is read, since ChilloutVR's list says nothing about who is online. |
| `roster-changed` | ChilloutVR `FRIEND_LIST_UPDATED`. | Trigger only: the window has the list read again. |
| `inbox` `{ change }` | VRChat `notification` (`invite`, `requestInvite`, `friendRequest`), `hide-notification`, `response-notification`, `clear-notification`. ChilloutVR `INVITES` (15), `REQUEST_INVITES` (20), `FRIEND_REQUESTS` (25). `change` is `add`, `remove` or `clear`. | `InboxService` only. Rows dedupe by sender and kind, cap at 50 per platform and may raise an invite or friend-request alert. `friend-added` and roster reads settle friend requests. Never reaches the renderer stream. |
| `connection` `{ health }` | [`ReconnectingPipeline`](../../src/main/services/adapters/ReconnectingPipeline.ts) on both platforms: `reconnecting` once when the loop starts, at each later dial and after close (the top bar says "Connecting"), `down` with no session, `live` on open. | Recorded by `AppStatusService` for `get-app-status`. `FriendLists` is sure of nobody's place until the new connection or a list says it. On `live` the window has the friends list read again. |
| `auth-invalidated` | Explicit logout on both platforms. VRChat: a data-path 401 (roster, metadata, self-invite, Explore). ChilloutVR: a data-path 401, a 403 confirmed by one key reauth, or a failed save of a rotated key. | `AccountBoundary` clears what the session read, the friends list with it. The window forgets everything it has of that account, checks the sign-in, and reads what is on screen anew once somebody is signed in. |

Rules when extending:

- Stay honest to the wire. Do not fabricate fields a platform does not send; that is why `friend-offline` carries only an id and `presence-snapshot` carries no profiles.
- Extend the union, `applyFriendEvent`, `FriendLists`, `FriendMoves` and their tests together. A metadata-only event must be no news.
- ChilloutVR friends never carry `status`, `statusDescription` or `trustRank`, and their presence is only `in-game` or `offline`.
- An adapter that said `auth-invalidated` connects again only for a session the platform has confirmed since. Everyone reads the friends list on `live`, and must not do so for a dead session.
