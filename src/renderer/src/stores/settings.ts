import { create } from 'zustand'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'

/**
 * The window's copy of the settings (VRX-21). Main holds them and their file;
 * `hooks/useSettingsPersistence` loads this copy and sends every edit back.
 */
interface SettingsState {
  settings: Settings
  /** Edits the file does not have yet, or null when it has them all. An empty
   *  one asks main to write what it still holds. */
  unsaved: Partial<Settings> | null
  /** The settings are loaded. Nothing is shown before (VRX-212), so a saved theme
   *  never replaces the default one on screen. */
  hydrated: boolean
  /** An edit is on its way to the file. */
  saving: boolean
  /** The last save failed. Stays set across later edits until one succeeds. */
  saveError: boolean
  /** VRX runs on defaults because main could not read the file. Ends with a save. */
  loadFallback: boolean
  /** Main found a damaged file this run and started over. Ends when the user hides the notice. */
  resetNotice: boolean
  updateSettings: (patch: Partial<Settings>) => void
  /** Sends the unsaved edits again. */
  retrySave: () => void
}

export const useSettingsStore = create<SettingsState>((set) => ({
  settings: DEFAULT_SETTINGS,
  unsaved: null,
  hydrated: false,
  saving: false,
  saveError: false,
  loadFallback: false,
  resetNotice: false,
  updateSettings: (patch) =>
    set((state) => {
      const changed = (Object.keys(patch) as (keyof Settings)[]).some(
        (key) => patch[key] !== state.settings[key]
      )
      if (!changed) return state
      return {
        settings: { ...state.settings, ...patch },
        unsaved: { ...state.unsaved, ...patch }
      }
    }),
  retrySave: () => set(({ unsaved }) => ({ unsaved: { ...unsaved } }))
}))
