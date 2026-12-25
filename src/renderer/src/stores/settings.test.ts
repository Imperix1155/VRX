import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { useSettingsStore } from './settings'

describe('useSettingsStore', () => {
  beforeEach(() => useSettingsStore.setState(useSettingsStore.getInitialState(), true))

  it('starts with the defaults, nothing loaded and nothing to save', () => {
    expect(useSettingsStore.getState()).toMatchObject({
      settings: DEFAULT_SETTINGS,
      unsaved: null,
      hydrated: false
    })
  })

  it('shows an edit at once and collects edits until they are saved', () => {
    useSettingsStore.getState().updateSettings({ theme: 'dark' })
    useSettingsStore.getState().updateSettings({ drawerOpener: 'avatar' })
    const { settings, unsaved } = useSettingsStore.getState()
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', drawerOpener: 'avatar' })
    expect(unsaved).toEqual({ theme: 'dark', drawerOpener: 'avatar' })
  })

  it('has nothing to save when nothing changes', () => {
    const { settings, updateSettings } = useSettingsStore.getState()
    updateSettings({ theme: settings.theme })
    expect(useSettingsStore.getState().unsaved).toBeNull()

    // An edit still waiting keeps waiting.
    updateSettings({ theme: 'dark' })
    updateSettings({ drawerOpener: settings.drawerOpener })
    expect(useSettingsStore.getState().unsaved).toEqual({ theme: 'dark' })
  })

  it('sends a value that was changed back: main may have the first change already', () => {
    const { theme } = DEFAULT_SETTINGS
    useSettingsStore.getState().updateSettings({ theme: 'light' })
    useSettingsStore.getState().updateSettings({ theme })
    expect(useSettingsStore.getState().unsaved).toEqual({ theme })
  })

  it('retries with the same edits', () => {
    useSettingsStore.getState().updateSettings({ theme: 'dark' })
    const { unsaved, retrySave } = useSettingsStore.getState()
    retrySave()
    expect(useSettingsStore.getState().unsaved).toEqual(unsaved)
    expect(useSettingsStore.getState().unsaved).not.toBe(unsaved)
  })
})
