/**
 * Settings persistence (VRX-23)
 *
 * electron-store backs the user's settings on disk (under `app.getPath('userData')`,
 * resolved by electron-store). The schema, defaults, and migration logic live in
 * `@shared/settings` (pure + unit-tested); this module is the thin main-process
 * wiring: load (migrate + validate on read, then persist the normalized form back)
 * and save (merge/validate immediately, then coalesce disk writes in main).
 *
 * electron-store 12 is still ESM-only, so it is bundled into the main process (not
 * externalized) — see `externalizeDepsPlugin` exclude in `electron.vite.config.ts`.
 * Schema migration stays in `@shared/settings`; this store is not given conf's
 * `migrations` option, so an existing settings file is read as plain JSON.
 */
import { existsSync, readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { app } from 'electron'
import Store from 'electron-store'
import {
  parseSettings,
  shouldPersistSettings,
  DEFAULT_SETTINGS,
  type Settings
} from '@shared/settings'
import log from '../logger'

let store: Store<Record<string, unknown>> | undefined
let settingsSnapshot: Settings | undefined
// True while the snapshot is in-memory defaults because the file could not be
// read (lock, permissions, I/O). Saving then would replace the user's real file
// with defaults plus one patch, so saveSettings re-reads the file first.
let settingsUnloaded = false
// True for the rest of this run once a damaged settings file was set aside and
// defaults took its place, so the shell can say why the choices are gone.
let settingsResetThisRun = false
const SETTINGS_SAVE_DEBOUNCE_MS = 250

interface SettingsSaveWaiter {
  resolve: (settings: Settings) => void
  reject: (error: unknown) => void
}

interface PendingSettingsSave {
  settings: Settings
  timer?: ReturnType<typeof setTimeout>
  waiters: SettingsSaveWaiter[]
}

let pendingSettingsSave: PendingSettingsSave | undefined

// Lazy: electron-store resolves the userData path via `app`, which is only ready
// after `app.whenReady()`. Constructing on first use keeps this import side-effect-free.
function getStore(): Store<Record<string, unknown>> {
  return (store ??= new Store<Record<string, unknown>>({ name: 'settings' }))
}

function isEmptyStore(raw: unknown): boolean {
  return (
    typeof raw === 'object' && raw !== null && !Array.isArray(raw) && Object.keys(raw).length === 0
  )
}

function settingsFile(): string {
  return join(app.getPath('userData'), 'settings.json')
}

/** A damaged file set aside earlier proves this is not a brand-new install. */
function hasCorruptSettingsFile(): boolean {
  try {
    return readdirSync(app.getPath('userData')).some((name) =>
      /^settings\.corrupt-\d+\.json$/.test(name)
    )
  } catch {
    return false
  }
}

/** What a brand-new install starts with: the defaults, and the welcome setup waiting. */
const FRESH_INSTALL_SETTINGS: Settings = { ...DEFAULT_SETTINGS, setupPending: true }

/**
 * Defaults standing in for choices VRX cannot read. How long to keep history is
 * the one default that deletes something, so it is Forever here: nothing saved
 * goes until the user says so again.
 */
const STAND_IN_SETTINGS: Settings = { ...DEFAULT_SETTINGS, activityKeepFor: 'forever' }

/**
 * Move an unparseable settings.json aside (renamed, never deleted, so its bytes
 * stay recoverable) and drop the cached store. conf rethrows the JSON
 * SyntaxError on every read, so without this every save failed and every
 * launch fell back to defaults until the user found and deleted the file.
 */
function moveCorruptSettingsFileAside(): void {
  const aside = `settings.corrupt-${Date.now()}.json`
  renameSync(settingsFile(), join(app.getPath('userData'), aside))
  store = undefined
}

/**
 * Load settings from disk, migrating + validating on read. Tidies legacy/older
 * files by writing the normalized form back — but NEVER overwrites a file written
 * by a newer build (that would strip its forward fields and lose data on a
 * rollback). Never throws — falls back to in-memory defaults if the store or a
 * migration fails. A file that is not valid JSON, or holds none, is renamed to
 * `settings.corrupt-<time>.json` so later saves can start a fresh file; any other
 * failure leaves the on-disk file intact. A normalization write failure
 * retains the loaded settings as unsaved for an explicit retry or quit flush.
 */
export function loadSettings(): Settings {
  // A queued snapshot is newer than disk until the coalesced write completes.
  // Serve it directly so renderer reloads cannot clobber the in-memory truth.
  if (pendingSettingsSave) return pendingSettingsSave.settings

  let raw: unknown
  let settings: Settings
  try {
    // Inside the try (audit W7 review): conf's `store` getter RETHROWS on a
    // corrupted JSON file — outside the try, that throw escaped the "never
    // throws" contract and (post-W7 bootstrap .catch) would exit-loop the app
    // on every launch until the file was hand-deleted.
    raw = getStore().store
    // No settings file yet (electron-store reads it as empty) means a brand-new
    // install: queue the welcome setup. The first launch writes the normalized
    // file below, so an existing install never reaches this branch again.
    // A file that was damaged and set aside also reads as empty; that user has
    // been here before, so they get defaults without the setup.
    if (!isEmptyStore(raw)) settings = parseSettings(raw)
    // conf reads any JSON that is not an object (`null`, a list) as empty too.
    else if (existsSync(settingsFile())) throw new SyntaxError('the file holds no settings')
    else settings = hasCorruptSettingsFile() ? STAND_IN_SETTINGS : FRESH_INSTALL_SETTINGS
  } catch (err) {
    // Plain string, not the raw Error: message/stack are non-enumerable, so the log
    // redaction hook's object-walk can't see inside an Error (house pattern).
    log.warn(
      'settings: load failed; using in-memory defaults',
      err instanceof Error ? err.message : String(err)
    )
    // Only a JSON syntax error proves the file is corrupt. Any other read
    // failure (permissions, I/O) leaves the file untouched.
    settingsUnloaded = true
    if (err instanceof SyntaxError) {
      try {
        moveCorruptSettingsFileAside()
        settingsUnloaded = false
        settingsResetThisRun = true
        log.warn('settings: corrupt file kept as settings.corrupt-*.json; saves start fresh')
      } catch (moveErr) {
        log.warn(
          'settings: could not move the corrupt file aside',
          moveErr instanceof Error ? moveErr.message : String(moveErr)
        )
      }
    }
    settingsSnapshot = STAND_IN_SETTINGS
    return settingsSnapshot
  }

  settingsSnapshot = settings
  settingsUnloaded = false
  // An already-normalized file needs no rewrite; skipping it keeps an atomic
  // write and fsync off every launch's path to the first window. conf's object
  // has no prototype, which alone would make the two unequal: compare a copy.
  if (shouldPersistSettings(raw) && !isDeepStrictEqual(Object.assign({}, raw), settings)) {
    try {
      getStore().store = settings
    } catch (err) {
      // The read succeeded: never substitute defaults for the user's settings
      // just because normalization could not be committed. Reuse the existing
      // pending snapshot and retry metadata without scheduling a timer loop.
      pendingSettingsSave = { settings, waiters: [] }
      log.warn(
        'settings: normalization write failed; retaining loaded settings for retry',
        err instanceof Error ? err.message : String(err)
      )
    }
  }
  return settings
}

/** Transient durability metadata for renderer hydration; never stored on disk. */
export function hasPendingSettingsSave(): boolean {
  return pendingSettingsSave !== undefined
}

/**
 * True while the snapshot is defaults standing in for a settings file that
 * could not be read. `get-settings` reports it so the renderer saves only its
 * own edits, never those defaults, until a save answers with the real file.
 */
export function isSettingsFallback(): boolean {
  return settingsUnloaded
}

/**
 * True when this run found a damaged settings file, kept it as
 * `settings.corrupt-<time>.json` and started from defaults. `get-settings`
 * reports it so the shell tells the user instead of resetting silently.
 */
export function wasSettingsFileReset(): boolean {
  return settingsResetThisRun
}

/** Cheap fire-time view for hot paths. Startup's first load populates it; the
 *  fallback keeps direct/test callers safe without changing IPC behavior. */
export function getSettingsSnapshot(): Settings {
  return settingsSnapshot ?? loadSettings()
}

/**
 * Merge a partial patch over the current in-memory settings immediately, then
 * coalesce disk persistence in main. The returned promise settles when the
 * coalesced write containing this snapshot settles.
 */
export function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  if (settingsUnloaded) {
    // The snapshot is defaults standing in for a file that could not be read.
    // Re-read it so the patch lands on the user's preferences, not on defaults.
    const inMemory = settingsSnapshot
    loadSettings()
    if (settingsUnloaded) {
      // Still unreadable: keep native policy in step with the UI, but never
      // write defaults over a file that may still hold the user's settings.
      settingsSnapshot = parseSettings({ ...(inMemory ?? STAND_IN_SETTINGS), ...patch })
      throw new Error('settings: refusing to save while the settings file cannot be read')
    }
  }
  // The renderer has already accepted the patch locally before this call. Keep
  // native fire-time policy coherent even when persistence must be refused or
  // the file cannot be read: apply the patch in memory BEFORE touching disk.
  // loadSettings never throws (it falls back to in-memory defaults).
  const next = parseSettings({ ...(settingsSnapshot ?? loadSettings()), ...patch })
  settingsSnapshot = next
  // A throwing read (e.g. corrupted JSON) rejects the save without overwriting
  // the unreadable file.
  const raw = getStore().store
  if (!shouldPersistSettings(raw)) {
    // Merging an old-shaped patch over a newer-version file would drop the newer
    // build's fields. Refuse rather than lose data — VRX-21 will own the UX.
    throw new Error('settings: refusing to overwrite settings written by a newer version')
  }

  return new Promise<Settings>((resolve, reject) => {
    const waiters = pendingSettingsSave?.waiters ?? []
    if (pendingSettingsSave) clearTimeout(pendingSettingsSave.timer)
    waiters.push({ resolve, reject })
    const timer = setTimeout(flushPendingSettingsSave, SETTINGS_SAVE_DEBOUNCE_MS)
    timer.unref()
    pendingSettingsSave = { settings: next, timer, waiters }
  })
}

/**
 * True when settings.json was written by a newer VRX (a rollback from Beta or
 * Dev, or an older reinstall). Saves are refused so its newer fields survive;
 * the renderer says so instead of offering a Retry that cannot work.
 */
export function isSettingsFileNewer(): boolean {
  try {
    return !shouldPersistSettings(getStore().store)
  } catch {
    return false
  }
}

/** Synchronously persist any queued settings snapshot (used by before-quit). */
export function flushPendingSettingsSave(): void {
  const pending = pendingSettingsSave
  if (!pending) return
  clearTimeout(pending.timer)
  try {
    if (!shouldPersistSettings(getStore().store)) {
      throw new Error('settings: refusing to overwrite settings written by a newer version')
    }
    getStore().store = pending.settings
    settingsSnapshot = pending.settings
    if (pendingSettingsSave === pending) pendingSettingsSave = undefined
    for (const waiter of pending.waiters) waiter.resolve(pending.settings)
  } catch (error) {
    for (const waiter of pending.waiters) waiter.reject(error)
    // Retain the snapshot for an explicit retry or quit flush, not a timer loop.
    pending.waiters = []
  }
}
