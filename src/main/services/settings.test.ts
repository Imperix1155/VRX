/**
 * What VRX runs on, and `settings.json` behind it. The settings themselves,
 * their defaults and their migrations are tested with `@shared/settings`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, SETTINGS_VERSION, type Settings } from '@shared/settings'
import { MemoryJson } from './__testutils__/memoryJson'
import { SettingsStore } from './settings'

vi.mock('electron', () => ({ app: {} }))
vi.mock('../logger', () => ({ default: { warn: vi.fn() } }))

/** Defaults standing in for lost choices: no saved history is deleted for its
 *  age, and nothing written in VRX goes to an account. */
const STAND_IN: Settings = {
  ...DEFAULT_SETTINGS,
  activityKeepFor: 'forever',
  saveNotesToAccounts: false,
  useGameFavorites: false
}

/** Waits out the moment between a change and its write. */
const written = (): Promise<unknown> => vi.advanceTimersByTimeAsync(250)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('reading the file', () => {
  it('starts a new install with the welcome setup waiting', () => {
    const file = new MemoryJson()
    const settings = new SettingsStore(file).current()
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, setupPending: true })
    // The setup still waits at the next launch.
    expect(file.value).toEqual(settings)
  })

  it('takes any file for an earlier run, also one with nothing in it', () => {
    expect(new SettingsStore(new MemoryJson({})).current()).toEqual(DEFAULT_SETTINGS)
  })

  it('brings an older file up to date once', () => {
    const file = new MemoryJson({ version: 14, theme: 'light', reconcileInterval: '10m' })
    const settings = new SettingsStore(file).current()
    expect(settings).toMatchObject({
      version: SETTINGS_VERSION,
      theme: 'light',
      reconcileInterval: '10m'
    })
    expect(file.value).toEqual(settings)

    // The next launch finds nothing to change, so it writes nothing.
    expect(new SettingsStore(file).current()).toEqual(settings)
    expect(file.writes).toBe(1)
  })

  it('reads it once, then answers from memory', () => {
    const file = new MemoryJson({ ...DEFAULT_SETTINGS })
    const read = vi.spyOn(file, 'read')
    const store = new SettingsStore(file)
    store.current()
    store.current()
    store.forWindow()
    expect(read).toHaveBeenCalledOnce()
  })

  it.each([
    ['cut-short text', '{"theme": "light",'],
    ['a list', []],
    ['nothing at all', null]
  ])('keeps a damaged file (%s) aside and starts over', (_label, damaged) => {
    const file = new MemoryJson(damaged)
    const store = new SettingsStore(file)
    expect(store.forWindow()).toEqual({
      settings: STAND_IN,
      unsaved: false,
      fallback: false,
      reset: true
    })
    expect(file.aside).toEqual([damaged])
    expect(file.value).toEqual(STAND_IN)
    // The notice belongs to the run that found it.
    expect(new SettingsStore(file).forWindow()).toMatchObject({ settings: STAND_IN, reset: false })
  })

  it('takes a missing file next to a damaged one for no new install', () => {
    const file = new MemoryJson()
    file.aside.push('{"theme": "light",')
    expect(new SettingsStore(file).current()).toEqual(STAND_IN)
  })
})

describe('a file that cannot be read', () => {
  const locked = (): { file: MemoryJson; store: SettingsStore } => {
    const file = new MemoryJson({ ...DEFAULT_SETTINGS, theme: 'light' })
    file.readError = new Error('EBUSY')
    return { file, store: new SettingsStore(file) }
  }

  it('stays as it is while defaults stand in for it', () => {
    const { file, store } = locked()
    expect(store.current()).toEqual(STAND_IN)
    expect(store.isStandIn()).toBe(true)
    expect(store.forWindow()).toMatchObject({ fallback: true, unsaved: false, reset: false })
    expect(file).toMatchObject({ aside: [], writes: 0 })
  })

  it('takes a change once it can be read, on top of what it holds', async () => {
    const { file, store } = locked()
    store.current()
    file.readError = null
    const saved = store.save({ notifyFriendOffline: true })
    await written()
    await expect(saved).resolves.toMatchObject({ theme: 'light', notifyFriendOffline: true })
    expect(file.value).toEqual(store.current())
    expect(store.isStandIn()).toBe(false)
  })

  it('refuses a change it cannot keep, and still runs on it', async () => {
    const { file, store } = locked()
    await expect(store.save({ notifyFriendOffline: true })).rejects.toThrow('cannot be read')
    expect(store.current().notifyFriendOffline).toBe(true)
    await written()
    expect(file.writes).toBe(0)
  })

  it('is tried again when the window loads its settings again, and main hears what it holds', () => {
    const { file, store } = locked()
    store.onChange = vi.fn()
    expect(store.forWindow().fallback).toBe(true)
    expect(store.onChange).not.toHaveBeenCalled()
    file.readError = null
    expect(store.forWindow()).toMatchObject({ settings: { theme: 'light' }, fallback: false })
    expect(store.onChange).toHaveBeenCalledExactlyOnceWith(store.current())
    expect(store.current().theme).toBe('light')
  })
})

describe('saving', () => {
  const opened = (raw: object = DEFAULT_SETTINGS): { file: MemoryJson; store: SettingsStore } => {
    const file = new MemoryJson(raw)
    const store = new SettingsStore(file)
    store.current()
    return { file, store }
  }

  it('tells main of every change at once, also one the file refuses', async () => {
    const { file, store } = opened()
    store.onChange = vi.fn()
    const saved = store.save({ theme: 'light' })
    expect(store.onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, theme: 'light' })
    await written()
    await saved
    file.writeError = new Error('ENOSPC')
    const refused = expect(store.save({ theme: 'dark' })).rejects.toThrow('ENOSPC')
    expect(store.onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, theme: 'dark' })
    await written()
    await refused
    expect(store.onChange).toHaveBeenCalledTimes(2)
  })

  it('keeps the version its own, whatever a change says', async () => {
    const { file, store } = opened()
    const saved = store.save({ theme: 'light', version: 99 })
    await written()
    await expect(saved).resolves.toMatchObject({ theme: 'light', version: SETTINGS_VERSION })
    expect(file.value).toEqual(store.current())
  })

  it('applies a change at once and turns quick ones into one write', async () => {
    const { file, store } = opened()
    const first = store.save({ theme: 'light' })
    const second = store.save({ drawerOpener: 'avatar' })
    expect(store.current()).toMatchObject({ theme: 'light', drawerOpener: 'avatar' })
    expect(store.forWindow().unsaved).toBe(true)

    await vi.advanceTimersByTimeAsync(249)
    expect(file.writes).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(file.writes).toBe(1)
    expect(file.value).toEqual(store.current())
    expect(await first).toEqual(store.current())
    expect(await second).toEqual(store.current())
    expect(store.forWindow().unsaved).toBe(false)
  })

  it('writes what still waits when VRX quits', async () => {
    const { file, store } = opened()
    const saved = store.save({ theme: 'light' })
    store.flush()
    expect(file.value).toMatchObject({ theme: 'light' })
    await expect(saved).resolves.toMatchObject({ theme: 'light' })
    await written()
    expect(file.writes).toBe(1)
  })

  it('keeps a change it could not write, for the next one or the quit', async () => {
    const { file, store } = opened()
    file.writeError = new Error('disk full')
    const failed = expect(store.save({ theme: 'light' })).rejects.toThrow('disk full')
    await written()
    await failed
    expect(store.current().theme).toBe('light')
    expect(store.forWindow().unsaved).toBe(true)

    const again = expect(store.save({ drawerOpener: 'avatar' })).rejects.toThrow('disk full')
    await written()
    await again

    file.writeError = null
    store.flush()
    expect(file.value).toMatchObject({ theme: 'light', drawerOpener: 'avatar' })
    expect(store.forWindow().unsaved).toBe(false)
  })

  it('says so when an older file could not be brought up to date, until it is', async () => {
    const file = new MemoryJson({ theme: 'light' })
    file.writeError = new Error('disk full')
    const store = new SettingsStore(file)
    expect(store.forWindow()).toMatchObject({ settings: { theme: 'light' }, unsaved: true })
    expect(file.value).toEqual({ theme: 'light' })

    // The window asks for the write without a change of its own.
    file.writeError = null
    const saved = store.save({})
    await written()
    await expect(saved).resolves.toEqual(file.value)
    expect(store.forWindow().unsaved).toBe(false)
  })

  it.each([
    ['at launch', true],
    ['while this one runs', false]
  ])('never writes over the file of a newer VRX that is there %s', async (_label, atLaunch) => {
    const newer = { ...DEFAULT_SETTINGS, version: SETTINGS_VERSION + 1, futureSetting: 'kept' }
    const { file, store } = opened(atLaunch ? newer : DEFAULT_SETTINGS)
    file.value = newer
    const refused = expect(store.save({ theme: 'light' })).rejects.toThrow('newer VRX')
    await written()
    await refused
    expect(file).toMatchObject({ value: newer, writes: 0 })
    // What VRX does still matches what the window shows.
    expect(store.current().theme).toBe('light')
    if (atLaunch) expect(store.current().version).toBe(newer.version)
  })
})
