import type { IpcInvokeChannel, IpcNotificationChannel } from '@shared/ipc'

export type RateLimitedIpcChannel = IpcInvokeChannel | IpcNotificationChannel

export interface RateLimitBudget {
  readonly max: number
  readonly windowMs: number
}

export type RateLimitWarn = (
  message: 'IPC rate limit exceeded',
  meta: { channel: RateLimitedIpcChannel }
) => void

interface RateLimitOptions<TResult> {
  clock?: () => number
  deny: () => TResult
  warn?: RateLimitWarn
}

export const IPC_RATE_LIMIT_BUDGETS = {
  // Snapshot reads and visible triggers remain distinct from the main wire budget.
  'set-explore-active': { max: 120, windowMs: 60_000 },
  'get-explore': { max: 120, windowMs: 60_000 },
  'get-explore-world': { max: 120, windowMs: 60_000 },
  'cancel-explore-world': { max: 120, windowMs: 60_000 },
  'get-explore-image': { max: 120, windowMs: 60_000 },
  'join-explore-room': { max: 20, windowMs: 60_000 },
  // The 5 s per-platform cooldown in main allows at most 24 changes/minute.
  'set-home-world': { max: 24, windowMs: 60_000 },
  // A world sheet reads its rating when it opens; main reuses an answer for 5 min.
  'get-world-rating': { max: 60, windowMs: 60_000 },
  // Like and Dislike presses. Main allows one VRChat change at a time, 1 s apart.
  'set-world-rating': { max: 30, windowMs: 60_000 },
  // Counted per platform (ipc/index.ts), so one platform's retries never use
  // up the other's reads. A denial reads as a slow-down, and the renderer asks
  // again after it.
  'get-friends': { max: 12, windowMs: 30_000 },
  // Three complete 200-friend paints fit in one burst at the exact boundary.
  'get-avatar': { max: 600, windowMs: 10_000 },
  // The Avatars page reads on open and on Refresh; main coalesces repeats.
  'get-avatar-library': { max: 30, windowMs: 60_000 },
  // The Dashboard reads the worn avatar when it opens with stale data.
  'get-current-avatar': { max: 30, windowMs: 60_000 },
  // One read per details panel opened.
  'get-avatar-details': { max: 60, windowMs: 60_000 },
  // The 5 s per-platform switch cooldown allows at most 24 switches/minute.
  'switch-avatar': { max: 24, windowMs: 60_000 },
  // Community reads follow a page opening or a press; main caches each answer
  // for 5 minutes, so repeats rarely reach a platform.
  'get-profile': { max: 60, windowMs: 60_000 },
  'get-profile-worlds': { max: 30, windowMs: 60_000 },
  'get-profile-groups': { max: 30, windowMs: 60_000 },
  // Searches go on Enter, 2 s apart per platform in main.
  'search-community': { max: 60, windowMs: 60_000 },
  'get-world-list': { max: 60, windowMs: 60_000 },
  'get-players-online': { max: 30, windowMs: 60_000 },
  'get-my-groups': { max: 30, windowMs: 60_000 },
  // The profile editor reads when it opens; main reuses an answer for 30 s.
  'get-own-profile': { max: 30, windowMs: 60_000 },
  // Save presses; main allows one per platform every 5 s.
  'save-own-profile': { max: 12, windowMs: 60_000 },
  // Read when a profile's Unfriend and block options open; main caches 5 minutes.
  'get-relationship': { max: 30, windowMs: 60_000 },
  // Confirmed presses; main allows one per platform at a time, then a 3 s pause.
  'social-action': { max: 20, windowMs: 60_000 },
  // Account settings normally loads once; repeated tab mounts stay harmless.
  'get-accounts': { max: 12, windowMs: 30_000 },
  // Two platforms can mount, invalidate, and retry without approaching this cap.
  'get-auth-status': { max: 12, windowMs: 30_000 },
  // Credential submission is human-paced, with room for several corrections.
  login: { max: 6, windowMs: 60_000 },
  // Short-code retries are human-paced but get extra room for mistypes/expiry.
  'verify-2fa': { max: 10, windowMs: 60_000 },
  // "Use my sign-in from this PC" is a deliberate button press, like login.
  'import-session': { max: 6, windowMs: 60_000 },
  // Sign-out is a deliberate human action and normally happens once.
  logout: { max: 6, windowMs: 60_000 },
  // Existing 3s per-friend cooldown permits at most 20 successful joins/minute.
  'join-instance': { max: 20, windowMs: 60_000 },
  // Shares the join coordinator's 3 s cooldown with `join-instance`.
  'join-invite': { max: 20, windowMs: 60_000 },
  // Existing 3s action cooldown permits at most 20 successful invites/minute.
  'self-invite': { max: 20, windowMs: 60_000 },
  // Read once per join dialog open; the answer is a cached local process check.
  'get-join-handoff': { max: 60, windowMs: 60_000 },
  // A human press on Quick launch; main opens at most one start per 20 s.
  'launch-game': { max: 20, windowMs: 60_000 },
  // The 7.5s status poll runs eight times/minute; this is a 3x allowance.
  'get-app-status': { max: 24, windowMs: 60_000 },
  'get-performance': { max: 40, windowMs: 60_000 },
  // Read when Settings opens Behavior and after its startup choice is saved.
  'get-login-item': { max: 60, windowMs: 60_000 },
  // Read on page open and after each coalesced change push (at most two a
  // second), with headroom for remounts.
  'get-activity': { max: 240, windowMs: 60_000 },
  // An open search reads twice after each push that changed the list, and once
  // more for every 2,000 rows open: this covers 6,000 rows open at two pushes
  // a second, with room for presses.
  'get-activity-page': { max: 720, windowMs: 60_000 },
  // Read again after each of those pushes while open, and once per press.
  'get-friend-history': { max: 240, windowMs: 60_000 },
  'get-instance-visits': { max: 240, windowMs: 60_000 },
  // One for each room open in the list: room for five.
  'get-instance-visit-people': { max: 720, windowMs: 60_000 },
  'clear-instance-log': { max: 20, windowMs: 60_000 },
  // A deliberate button press.
  'clear-activity': { max: 20, windowMs: 60_000 },
  // External links are human-clicked; 30/minute still bounds a click loop.
  'open-url': { max: 30, windowMs: 60_000 },
  // Settings hydrate once per renderer load, with ample reload/remount headroom.
  'get-settings': { max: 12, windowMs: 30_000 },
  // The Accounts card reads this on open and after each change push.
  'get-auto-backup': { max: 30, windowMs: 60_000 },
  // Every settings mutation persists; two changes/second allows rapid controls.
  'save-settings': { max: 120, windowMs: 60_000 },
  // Drawer reads can follow rapid roster navigation without blocking the user.
  'get-friend-note': { max: 90, windowMs: 60_000 },
  // Blur-triggered note saves are human-paced; one/second is generous.
  'set-friend-note': { max: 60, windowMs: 60_000 },
  // One check per drawer opened (reused for 5 minutes in main), one after each
  // saved edit, and the user's choices. Main spaces the writes 2 s apart.
  'sync-friend-note': { max: 60, windowMs: 60_000 },
  // Alert picks follow the same human-paced drawer and Settings use as notes.
  'get-alert-picks': { max: 90, windowMs: 60_000 },
  'set-alert-pick': { max: 60, windowMs: 60_000 },
  'set-friend-alert': { max: 60, windowMs: 60_000 },
  // Favorites: the Friends list, drawer and Explore read them; stars are clicks.
  'get-favorite-friends': { max: 90, windowMs: 60_000 },
  'set-favorite-friend': { max: 60, windowMs: 60_000 },
  'get-favorite-worlds': { max: 90, windowMs: 60_000 },
  'set-favorite-world': { max: 60, windowMs: 60_000 },
  // Game favorites: main reads the account once per sign-in and answers the
  // rest from memory; writes are presses, spaced 2 s apart in main.
  'get-game-favorites': { max: 90, windowMs: 60_000 },
  'set-game-favorite': { max: 30, windowMs: 60_000 },
  'get-linked-profiles': { max: 90, windowMs: 60_000 },
  'change-linked-profile': { max: 60, windowMs: 60_000 },
  // Hydration is once per renderer load; three allows dev remount/reload churn.
  'renderer-hydrated': { max: 3, windowMs: 60_000 },
  // Updater state is queried on mount and after every push; cheap and infrequent.
  'updater:get-state': { max: 12, windowMs: 30_000 },
  // Manual check/download/install are deliberate human actions.
  'updater:check': { max: 6, windowMs: 60_000 },
  'updater:download': { max: 6, windowMs: 60_000 },
  'updater:install': { max: 6, windowMs: 60_000 },
  // A deliberate button press that opens a file-manager window.
  'open-logs-folder': { max: 6, windowMs: 60_000 },
  // A deliberate button press that opens a browser tab.
  'open-bug-report': { max: 6, windowMs: 60_000 },
  // A deliberate button press that sends one local datagram.
  'test-vr-alert': { max: 10, windowMs: 60_000 },
  // The picture is read once per renderer load, with reload/remount headroom.
  'get-app-background': { max: 12, windowMs: 30_000 },
  // Deliberate button presses; choosing opens a native dialog.
  'choose-app-background': { max: 10, windowMs: 60_000 },
  'clear-app-background': { max: 10, windowMs: 60_000 },
  // A deliberate press that opens a native save dialog.
  'export-data': { max: 10, windowMs: 60_000 },
  'import-vrcx-history': { max: 6, windowMs: 60_000 },
  'backup-history': { max: 10, windowMs: 60_000 },
  'restore-history': { max: 6, windowMs: 60_000 },
  // Choosing a folder opens a native dialog. Resetting it is the same kind of press.
  'choose-auto-backup-folder': { max: 10, windowMs: 60_000 },
  'reset-auto-backup-folder': { max: 10, windowMs: 60_000 },
  // Restoring history is a deliberate press, same budget as a manual restore.
  'restore-auto-backup': { max: 6, windowMs: 60_000 },
  // Re-read after each inbox push; pushes are bounded by what the sockets send.
  'get-inbox': { max: 240, windowMs: 60_000 },
  // Human clicks that only hide rows locally.
  'dismiss-inbox-item': { max: 120, windowMs: 60_000 },
  'clear-inbox': { max: 30, windowMs: 60_000 },
  // Human presses that each send one friend write; main spaces them 2 s apart
  // per platform and queues at most 5, so these sit above that pace.
  'answer-friend-request': { max: 30, windowMs: 60_000 },
  'send-friend-request': { max: 20, windowMs: 60_000 }
} as const satisfies Record<RateLimitedIpcChannel, RateLimitBudget>

/** Existing structured result channels keep their result shape on denial. */
export function ipcRateLimitDenial(channel: IpcInvokeChannel): unknown {
  switch (channel) {
    case 'login':
    case 'verify-2fa':
    case 'import-session':
      return { ok: false, needs2fa: false, error: 'rate_limited' }
    case 'join-instance':
    case 'join-explore-room':
    case 'join-invite':
    case 'self-invite':
    case 'launch-game':
    case 'switch-avatar':
    case 'answer-friend-request':
    case 'send-friend-request':
    case 'save-own-profile':
    case 'social-action':
    case 'set-home-world':
    case 'set-world-rating':
    case 'set-friend-note':
    case 'sync-friend-note':
    case 'set-alert-pick':
    case 'set-friend-alert':
    case 'set-favorite-friend':
    case 'set-favorite-world':
    case 'set-game-favorite':
    case 'get-linked-profiles':
    case 'change-linked-profile':
    case 'test-vr-alert':
    case 'export-data':
    case 'import-vrcx-history':
    case 'backup-history':
    case 'restore-history':
    case 'choose-auto-backup-folder':
    case 'reset-auto-backup-folder':
    case 'restore-auto-backup':
      return { ok: false, reason: 'rate-limited' }
    case 'get-game-favorites':
      return { state: 'rate-limited' }
    default:
      throw new Error('rate_limited')
  }
}

/** Pure sliding window; production creates one closure per process and channel. */
export function withRateLimit<TArgs extends unknown[], TResult>(
  channel: RateLimitedIpcChannel,
  budget: RateLimitBudget,
  handler: (...args: TArgs) => TResult,
  options: RateLimitOptions<TResult>
): (...args: TArgs) => TResult {
  const clock = options.clock ?? (() => performance.now())
  const timestamps: number[] = []
  let lastNow = Number.NEGATIVE_INFINITY
  let nextWarningAt = Number.NEGATIVE_INFINITY

  const isAllowed = (): boolean => {
    try {
      if (!Number.isFinite(budget.max) || budget.max <= 0) return true
      if (!Number.isFinite(budget.windowMs) || budget.windowMs <= 0) return true

      const now = clock()
      if (!Number.isFinite(now) || now < lastNow) return true
      lastNow = now

      const cutoff = now - budget.windowMs
      while (timestamps[0] !== undefined && timestamps[0] <= cutoff) timestamps.shift()

      if (timestamps.length < budget.max) {
        timestamps.push(now)
        return true
      }

      if (now >= nextWarningAt) {
        nextWarningAt = timestamps[0]! + budget.windowMs
        try {
          options.warn?.('IPC rate limit exceeded', { channel })
        } catch {
          // Logging must never make a denial crash the main process.
        }
      }
      return false
    } catch {
      // A limiter fault must fail open so normal IPC behavior is preserved.
      return true
    }
  }

  return (...args: TArgs): TResult => {
    if (!isAllowed()) return options.deny()
    return handler(...args)
  }
}
