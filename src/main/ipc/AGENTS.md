# src/main/ipc

## Purpose

The narrow, typed renderer-to-main boundary. `handle.ts` is the one way in;
each domain file says what its requests look like and calls main-owned
services. Persistence, network, cache and account-transition policy stay in
services.

## Ownership

- [`@shared/ipc`](../../shared/ipc.ts) defines invoke, notification and push
  types. The catalog's
  [IPC section](../../../docs/internal-api/2-ipc-channels.md) lists each
  channel, its input, result and budget.
- `handle.ts` is the only user of `ipcMain`: `handle(channel, shape, answer)`
  for a request, `listen(channel, hear)` for a notification. It checks the
  sender, then the budget, then the shape, and only then calls the domain's
  `answer`. `app.ts` calls each domain's `register…Handlers`.
- `security.ts` owns `isTrustedIpcSender`, `rate-limit.ts` owns budgets and
  denial shapes, `schemas.ts` holds the parts several requests share, and
  `url-allowlist.ts` owns the pure `isAllowedUrl` and `isAllowedLaunchUrl`
  predicates.
- The preload bridge ([`index.ts`](../../preload/index.ts), built from
  [`@shared/bridge`](../../shared/bridge.ts)) exposes typed methods and
  subscriptions only. It may normalize the `rate_limited` error, adds no
  authority or policy, and every subscription returns an unsubscribe.

## Local Contracts

- **Trust.** `handle` and `listen` ask `isTrustedIpcSender(event.senderFrame)`
  first. Anyone else gets an error and spends no budget. Dev trusts the
  exact `ELECTRON_RENDERER_URL` origin. Built runs trust only the top-level
  `out/renderer/index.html` under the app path, never another file or a
  subframe.
- **Validation.** Every channel has a zod shape: strict objects, allowlisted
  platforms, length caps; `nothing` where nothing is asked for. A request of
  another shape is rejected with `Invalid <channel> request` and never reaches
  the domain, which takes its request as typed. The window reads that as a
  failure like any other. Log no request data; denial logs carry platform and
  reason only.
- **Budgets.** Every invoke and notification channel has an
  `IPC_RATE_LIMIT_BUDGETS` entry (`satisfies` enforces it). Windows are
  timer-free and monotonic and warn once per window. Action channels return
  their typed denial (`{ ok: false, reason: 'rate-limited' }`); query channels
  throw `rate_limited`. Never return retry timing or payloads.
- **Push channels** are main-to-renderer only. Never make one callable.
- **Authority.** The renderer never chooses an account, a world ID to act on, a
  launch URL or a file path. Writes accept only a platform, bounded IDs main
  already knows (a friend, a listed search result, an inbox row, an issued
  world reference, a listed avatar) and the user's text, and delegate to the
  owning service, which decides who may be acted on and paces the write.
  A request about one account's data names that account (`AccountRef`) only so
  main can compare it with the one signed in. Any other account gets `null` or
  `stale`, and nothing is written.
- **Join.** `join-instance` order: allow-join setting, `FriendLists.locate`,
  `isFriendJoinable`, `expectedTarget` comparison by `hotInstanceKey`
  (never launch input), adapter URL build, `isAllowedLaunchUrl`, then
  `GameHandoff.deliver` under `JoinCoordinator`. The Join captures the
  signed-in account first and `deliver` rechecks it after each wait; a changed
  account gets `stale` and nothing launches. `join-invite`
  takes an inbox row key and nothing else: main reads where the invite leads
  from `InboxService.inviteTarget`, then follows the same URL build,
  allowlist, account fence, coordinator and hand-off. A request with a place
  or a link is refused.
- **Links.** `open-url` opens only `isAllowedUrl` HTTPS links. Game schemes
  are reachable only from main-built join paths. `launch-game` (Quick launch)
  takes a platform and nothing else: main builds that game's Steam link,
  checks it with `isAllowedGameStartUrl`, leaves an open game alone and makes
  no platform request. `open-logs-folder`,
  `open-bug-report`, `test-vr-alert` and the `*-app-background` channels take
  no input; their results carry typed reasons, never paths or error text.
- **Local-only channels.** Inbox, Activity, local favorites, alert picks,
  linked profiles and settings never reach a platform.
- **Auth.** `login` and `verify-2fa` route by the validated platform and never
  log or return credentials. `import-session` takes only a platform and runs
  the injected importer. `logout` runs `onLogout` only after `clearSession()`
  succeeded and logs a throwing callback instead of failing the sign-out.
- **Friends list.** `get-friends` answers with main's own list once it was read
  (`FriendLists.read`). Only a complete read takes anyone off it; a failed one
  changes nothing. Admission limits and queue overflow surface as `rate_limited`.
- **Settings.** `save-settings` accepts only a plain-object patch and rejects
  a newer-file or failed write, so the renderer never reports an unsaved
  preference as saved. `get-settings` marks a pending save as `unsaved`.
- `get-avatar` takes a length-capped URL, delegates to `AvatarCache` and
  returns a `data:` result or `null`. It never exposes fetch, cookies or
  redirects.

## Work Guidance

- Add a channel only when no catalogued channel fits. Change `@shared/ipc`,
  `@shared/bridge`, the budget table, the handler and its tests, the design
  guide's `fixture-bridge.ts` and the catalog together.
- Keep URL predicates pure and tested without Electron. `get-app-status`
  returns the live `AppStatusService.snapshot()`, never a fixed value.

## Verification

- Run the changed handler's tests, plus `handle.test.ts` and
  `src/preload/index.test.ts` when `handle`, a budget or the bridge changes,
  then the root gate. `handle.test.ts` also checks that every channel has one
  handler and that `app.ts` registers every domain.
- Tests ask as the window does, with `ask`, `event` and `expectRefused` from
  `__testutils__/ipcTestKit.ts`, imported before the handlers. Sender checks,
  budgets and denials are covered once, in `handle.test.ts`; a domain's tests
  cover its request shape, stale accounts and what it passes on. URL or launch
  changes need exact allowlist and target-mismatch cases.
- Confirm no handler leaks credentials, raw errors, locations or URLs in logs.

## Child DOX Index

No child contracts. Each handler file is one domain under this contract.
