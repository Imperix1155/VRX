import type { LoadedSettings } from '@shared/ipc'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'

/** What main answers a window that loads its settings; `notes` says what is wrong with the file. */
export const loadedSettings = (
  settings: Partial<Settings> = {},
  notes: Partial<LoadedSettings> = {}
): LoadedSettings => ({
  settings: { ...DEFAULT_SETTINGS, ...settings },
  unsaved: false,
  fallback: false,
  reset: false,
  ...notes
})
