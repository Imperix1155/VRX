# src/renderer

## Purpose

The sandboxed React and Tailwind UI. It presents main-process data and calls
the typed preload bridge. It never gains Electron, Node, credential, network,
or launch authority.

## Ownership

- `index.html` holds the shipped CSP. `src/App.tsx` owns the settings
  hydration gate, the welcome-setup gate (`components/setup`, before the shell
  and login), the auth gate, and the app-wide subscriptions it mounts once
  (`useLiveFriendEvents`, `useLinkedProfileEvents`, `useHistoryEvents`,
  `useInboxEvents`, the hot-instance alert navigation).
- `src/components`, `hooks`, `queries` (TanStack Query), `stores` (Zustand),
  `utils` (pure helpers), `i18n` with `locales/en` and `locales/ja`, and
  `assets` (`main.css` tokens, local fonts).
- Look up symbols in the [internal API catalog](../../docs/INTERNAL-API.md),
  mostly its [renderer section](../../docs/internal-api/5-renderer.md).

## Local Contracts

**Boundary**

- Use `window.vrx` and `@shared/ipc` types. Do not duplicate channel types,
  bypass the bridge, treat opaque references as IDs or URLs, or expect
  main-only cooldown, session, or error detail.
- ESLint enforces the boundary: no `electron`, `node:*`, main or preload
  imports here (tests excepted), and no `console` in app code.
- The CSP is `style-src 'self'` with no `unsafe-inline`. React `style={}` is
  allowed; `<style>` elements, `setAttribute('style', …)`, `cssText`,
  `dangerouslySetInnerHTML`, and `innerHTML` are not
  (`scripts/dev-style-csp.test.ts`).
- DOM images are main-issued `data:` URLs with neutral fallbacks. Fonts are
  local, with their licenses and `SOURCES.json`; never load remote fonts.

**Boot and auth**

- Show `BootSplash` until settings hydrate, then notify main once. A platform
  in `authenticated` or `error` state, or a failed auth query, also while
  Retry runs it again (`isAuthCheckFailing`), enters the shell; other pending
  auth keeps the splash, so login never flashes over a restored session.
- The sign-in screen and the account cards share `useAuthFlow` and
  `SignInForm`. The screen empties a platform's form when its tab is left and
  locks the tabs while something is sent or a code is asked for. A
  `sessionCleared` result sets known unauthenticated state.
- Auth status is invalidation-driven: a page mounting never re-checks it,
  because a VRChat check is a real API request. The only interval re-checks an
  `error` status once a minute (`AUTH_ERROR_RECHECK_MS`).
- While `setupPending` is true the welcome setup replaces the shell and login.
  Only Hot Instances, Activity, Inbox, Explore, Search and Groups can be hidden
  (`isPageShown`); a hidden active page falls back to the Dashboard. The
  Avatars page always shows. The sidebar follows `sidebarOrder`; Settings is
  never in that list and always renders last.

**State**

- TanStack Query owns server and cache state. Zustand holds view state and the
  hydrated settings snapshot; stores never import each other. Do not add server
  data to a store.
- App-wide pushes reach the cache only through the hooks `App` mounts. A
  component may subscribe only to clean up its own local state.
- Only the `friends` namespace persists (`queries/cache.ts`): validated, 24 h
  maximum age, keyed to the app version and `CACHE_SCHEMA_VERSION`. Bump that
  version when the persisted shape changes. Images and notes never persist.

**Friends rosters**

- `useFriends` runs only while auth is `authenticated` or `error`. The
  reconcile cadence comes from settings, with jitter; WebSocket events are the
  live path. An absent cache differs from a known empty roster. A partial
  roster keeps cached omissions; only a complete roster makes an absence
  authoritative. `mergeKnownInstanceMetadata` fills missing world or group
  metadata only for the same world or group; fresh values win.
- VRChat deltas journal on the pending IPC transport (`friendEventReplay.ts`),
  shared across query cancellation because main coalesces reads. They replay in
  structural sharing before publication, never in a key-only success listener,
  comparing each event's `rosterRevision` with its row's physical-read
  provenance. Malformed provenance is a refresh error: partial `coveredIds`
  must equal the unique returned IDs and override IDs must be returned rows.
  Rejection keeps the prior cache and fences.
- One bounded fence per query client also orders late pushes. Partial coverage
  merges listed IDs only; complete snapshots replace all fences. Accumulation
  beyond twice `MAX_FRIENDS` is rejected without evicting evidence. Account
  boundaries discard transports and fences. CVR snapshot replay is separate.
- Combined Friends state ignores disabled platforms for pending, error,
  fetching, and refresh, and keeps memoized array identity.

**Account-bound data**

- Friend, linked-profile, Explore, note, note-sync, alert-pick, favorite,
  game-favorite, avatar, community and own-profile queries cancel
  old work and clear data and fences at identity or auth boundaries. Community
  answers and game favorites kept through a data-path 401 reset when the same
  account returns, since main forgot them at the 401. Avatar
  libraries otherwise stay in memory for the session, keyed by account. An old reply never publishes
  under the replacement account.
- `projectLinkedFriends` projects only qualified people; raw friend caches stay
  account-scoped. Linked snapshots keep the newest `storeRevision` within a
  lease, and main-owned `accountIds` keep ownership through transient auth
  errors. Shared person notes are installation-global. Drafts stay in memory,
  saves are serialized and retried only explicitly, and requests never choose
  note or account ownership.

**Join and Explore**

- `useJoinInstance` and `JoinConfirmDialog` own the one join flow for friends,
  hot instances, Explore, and invite rows. The renderer sends a friend ID with
  the reviewed target, an opaque `selectionRef`, or an inbox row key; main
  decides and launches. An invite's place never reaches the renderer. Failure
  feedback clears on its own after `JOIN_FAILURE_MS`, or sooner at another
  attempt or an account boundary. Retries reuse the flow and never run
  automatically. A Join main refuses as `stale` while the connection shows
  live reads the friends list once (`STALE_JOIN_REREAD_MIN_MS` apart at most).
- Explore and the Dashboard preview share ranking, selection, and the
  non-modal sheet; Search and Explore's New and Recently updated tabs open the
  same sheet for main-adopted worlds. `useExploreCoordinator` is the only
  discovery trigger. It also declares Explore active on Search (for its world
  pictures and sheet) without loading Popular now there:
  visibility, focus, and connectivity wakes, gated by account and platform. No
  polling; timers serve only local freshness and typed image deferrals.
- Explore reads, selection, and images are fenced by generation, account,
  close, and reference identity. A loading world sheet waits for
  `explore-changed` and a cache-only reread. A manual open or refresh may
  recover one expired reference: Popular now from its snapshot, Search and
  the lists by re-reading their own results. Only typed image deferrals retry, within a
  bound. Sheets distinguish incomplete coverage, verified emptiness, stale
  data, and typed denials.

**Design and accessibility**

- Follow [`docs/DESIGN.md`](../../docs/DESIGN.md): tokens only, dark and light
  parity, the layered glass classes in `main.css` (`.glass` with
  `.glass-panel`, `.glass-sheet`, `.glass-layer`, `.platform-row`,
  `.setting-card`, `.glass-chip`; menus and dialogs `.glass-information`),
  platform text or glyphs beside color, and separate presence state and
  VRChat status. Never put a `backdrop-filter` on an element that contains a
  fixed overlay; panels and sheets blur on `::after` for that reason. A new or
  changed token in `main.css` runs `npm run design:tokens`. Ask Me
  and DND locations never reach labels, images, accessible names, or actions.
  Use the shared `isWorldHidden`, `isHotInstanceMember`, `hotInstanceKey`, and
  `isFriendJoinable`; no local copies.
- Reuse overlay primitives. Every modal is a `Dialog` or a `ConfirmDialog`, on
  the browser's own `<dialog>`. Everything else that opens over the page
  (`BottomSheet`, `SmallPanel`, `ContextMenu`, friend details) is not modal and
  gets Escape, the press outside and its focus from `useOverlay`: no key or
  pointer listeners of its own. Segmented controls keep radiogroup keyboard
  behavior. Every workflow stays reachable at 900x670.
  Virtualized friend rows keep stable section identity, recover focus when a
  focused row disappears, and keep TanStack Virtual's default `useFlushSync`.
  The scrollport is `clientHeight`; jsdom tests that render rows stub it.
  Row measurement still falls back to `offsetHeight`.
- All copy goes through i18next with every key in en and ja. Helpers and tests
  that pass a dynamic key use `Translate` from `i18n/translate.ts`
  (`asTranslate` adapts `useTranslation().t`).
- Quick launch (`DashboardQuickLaunch`) sends `launchGame` a platform and
  nothing else, once per press; main decides what opens.
- Quick reorder: `reorderMode` (session-only, `useReorderMode`) lets the
  sidebar pages be dragged with `useDragReorder` or moved with the arrow
  keys. The Dashboard's `DashboardReorderList` is the same `packDashboardRows`
  grid as the dashboard. Blocks pack left, with the fill after the last one.
  A drag lifts a block and drops it on either side of another, or into the
  gap for a new row; either edge snaps to a width; left and right do that
  from the keyboard. A
  sidebar move writes `sidebarOrder` through `mergeShownOrder`; a Dashboard
  move writes `dashboardLayout`. Compact for Hot Instances and Popular now is `dashboardCompact`.
  In reorder mode that Compact control sits in the block header, left of the
  width label.
  A right-click on a block sets its width, whether a short row expands, and,
  for those two, Compact, without opening reorder mode. The menu is offered only while
  `quickReorder` is on. The Dashboard sections stay mounted while the grid shows.
- Settings change through `@shared/settings`. A collapsed parent card keeps
  its child values (Allow joining keeps Confirm join and launch mode).
  Stable, Beta, and Dev sit in the Automatic updates card on About, beside
  the on/off control and the check button. They are not their own section.
- Error boundaries, the document-drop guard, and explicit local diagnostics
  copy belong here.

## Work Guidance

Read `docs/DESIGN.md` and look at the design guide (`npm run guide:dev`)
before UI work, and read the relevant catalog
entries before changing a query, hook, store, utility, bridge call, or shared
type. Current source is the implementation record; examples and old notes do
not authorize behavior changes.

## Verification

Run focused tests for changed queries, hooks, components, accessibility, or
fencing. `test-utils/setup.ts` gives each test a whole `window.vrx` that never
answers; a test sets the answers it needs with `stubBridge({…})`. For UI changes, inspect the production component or guide scene in
both themes at 900x670. Run the root gate for application changes.

## Child DOX Index

No child contracts.
