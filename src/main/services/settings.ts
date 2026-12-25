/**
 * The user's settings (VRX-23): what VRX runs on, and `settings.json` behind it.
 * The schema, defaults and migrations are in `@shared/settings`.
 *
 * A change counts at once and reaches the file a moment later, so quick changes
 * are one write. A file that could not be read, or that a newer VRX wrote, is
 * never written over.
 */
import { isDeepStrictEqual } from 'node:util'
import { isRecord } from '@shared/isRecord'
import type { LoadedSettings } from '@shared/ipc'
import {
  DEFAULT_SETTINGS,
  parseSettings,
  shouldPersistSettings,
  type Settings
} from '@shared/settings'
import log from '../logger'
import { errorCode } from './errorCode'
import type { JsonFileStorage } from './jsonFile'
import { StoredJson } from './storedJson'

const SAVE_DELAY_MS = 250

/** What a brand-new install starts with: the defaults, and the welcome setup waiting. */
const FRESH_INSTALL_SETTINGS: Settings = { ...DEFAULT_SETTINGS, setupPending: true }

/**
 * Defaults standing in for choices VRX cannot read. How long to keep history is
 * the one default that deletes something, so it is Forever here: nothing saved
 * goes until the user says so again.
 */
const STAND_IN_SETTINGS: Settings = { ...DEFAULT_SETTINGS, activityKeepFor: 'forever' }

export class SettingsStore {
  private settings: Settings | null = null
  /** The file is there but could not be read; `settings` stands in for it. */
  private unreadable = false
  /** This run found a damaged file and started over. */
  private startedOver = false
  /** Set while the file does not hold `settings` yet: the write that is coming,
   *  or nothing in it after one that failed. */
  private unsaved: { timer?: NodeJS.Timeout; written?: PromiseWithResolvers<Settings> } | null =
    null

  constructor(private readonly file: JsonFileStorage) {}

  /** What VRX runs on. Reads the file the first time only. */
  current(): Settings {
    return this.settings ?? this.load()
  }

  /** Whether defaults stand in for a file that could not be read. */
  isStandIn(): boolean {
    return this.unreadable
  }

  /** What the window starts from. */
  forWindow(): LoadedSettings {
    const settings = this.unreadable ? this.load() : this.current()
    return {
      settings,
      unsaved: this.unsaved !== null,
      fallback: this.unreadable,
      reset: this.startedOver
    }
  }

  /**
   * Applies a change at once, also when it cannot be saved: what VRX does always
   * matches what the window shows. Resolves when the file has it.
   */
  async save(patch: Partial<Settings>): Promise<Settings> {
    // The file may be readable by now, and the change belongs on what it holds.
    if (this.unreadable) this.load()
    this.settings = parseSettings({ ...this.current(), ...patch })
    if (this.unreadable) throw new Error('settings: the file cannot be read')
    clearTimeout(this.unsaved?.timer)
    const written = this.unsaved?.written ?? Promise.withResolvers<Settings>()
    this.unsaved = { written, timer: setTimeout(() => this.flush(), SAVE_DELAY_MS).unref() }
    return written.promise
  }

  /** Writes what is waiting now. A write that fails stays for the next save, or for the quit. */
  flush(): void {
    if (this.settings === null || this.unsaved === null) return
    const { timer, written } = this.unsaved
    clearTimeout(timer)
    try {
      if (!shouldPersistSettings(this.file.read())) {
        throw new Error('settings: the file is from a newer VRX')
      }
      this.file.write(this.settings)
      this.unsaved = null
      written?.resolve(this.settings)
    } catch (error) {
      log.warn('settings: could not save', errorCode(error))
      this.unsaved = {}
      written?.reject(error)
    }
  }

  /** Never throws: a file it cannot read is left alone. */
  private load(): Settings {
    let raw: unknown
    try {
      raw = this.file.read()
      if (raw !== undefined && !isRecord(raw)) {
        this.file.setAside()
        this.startedOver = true
        log.warn('settings: damaged file kept as settings.corrupt-*.json; starting over')
        raw = undefined
      }
    } catch (error) {
      if (!this.unreadable) {
        log.warn('settings: could not read the file; using defaults', errorCode(error))
      }
      this.unreadable = true
      return (this.settings ??= STAND_IN_SETTINGS)
    }
    this.unreadable = false
    if (raw !== undefined) this.settings = parseSettings(raw)
    // A damaged file, now or in an earlier run, means this is no new install.
    else this.settings = this.file.wasSetAside() ? STAND_IN_SETTINGS : FRESH_INSTALL_SETTINGS
    // An older file is brought up to date at once; one that says the same already
    // costs no write at launch.
    if (shouldPersistSettings(raw) && !isDeepStrictEqual(raw, this.settings)) {
      this.unsaved = {}
      this.flush()
    }
    return this.settings
  }
}

export const settingsStore = new SettingsStore(new StoredJson('settings'))
