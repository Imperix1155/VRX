import { useEffect, useState } from 'react'
import type { LoadedSettings } from '@shared/ipc'
import { isRateLimitedError } from '../queries/queryClient'
import { useSettingsStore } from '../stores/settings'

/** Waits before another try when main turned a burst of requests away. */
const LOAD_RETRY_DELAYS_MS = [250, 500]

async function loadSettings(): Promise<LoadedSettings> {
  for (const delay of LOAD_RETRY_DELAYS_MS) {
    try {
      return await window.vrx.getSettings()
    } catch (error) {
      if (!isRateLimitedError(error)) throw error
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
  return window.vrx.getSettings()
}

/**
 * Loads the settings from main and sends edits back (VRX-184). Mounted once, in
 * App.tsx.
 *
 * A save carries only what was edited, so an old copy in the window can never
 * overwrite what main holds. Edits go to main at once; main turns quick ones
 * into one write. A failed save keeps its edits here, and the next edit or Retry
 * sends them again.
 *
 * Settings that cannot be loaded at all go to the error boundary: a window that
 * looks normal and forgets every choice would be worse.
 */
export function useSettingsPersistence(): void {
  const hydrated = useSettingsStore((s) => s.hydrated)
  const unsaved = useSettingsStore((s) => s.unsaved)
  const [loadError, setLoadError] = useState<Error | null>(null)

  useEffect(() => {
    let mounted = true
    loadSettings().then(
      (loaded) => {
        if (!mounted) return
        useSettingsStore.setState(({ unsaved: edits }) => ({
          // An edit made in the meantime stays.
          settings: { ...loaded.settings, ...edits },
          unsaved: edits ?? (loaded.unsaved ? {} : null),
          loadFallback: loaded.fallback,
          resetNotice: loaded.reset,
          hydrated: true
        }))
      },
      (cause: unknown) => {
        if (mounted) setLoadError(new Error('Settings failed to load', { cause }))
      }
    )
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    // Not before the load, whose answer would replace main's answer to a save.
    if (!hydrated || !unsaved) return
    useSettingsStore.setState({ saving: true })
    // A later edit sends these again with its own, so only the last answer counts.
    const settle = (result: Partial<ReturnType<typeof useSettingsStore.getState>>): void => {
      if (useSettingsStore.getState().unsaved === unsaved) {
        useSettingsStore.setState({ ...result, saving: false })
      }
    }
    window.vrx.saveSettings({ patch: unsaved }).then(
      // Main's answer is what the file holds now, also when it had to be read again.
      (settings) => settle({ settings, unsaved: null, saveError: false, loadFallback: false }),
      () => settle({ saveError: true })
    )
  }, [hydrated, unsaved])

  if (loadError) throw loadError
}
