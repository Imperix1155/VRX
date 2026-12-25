import { useEffect } from 'react'
import { useSettingsStore } from '../stores/settings'

/**
 * When a game starts, main turns Do not disturb off and tells the window.
 * Apply that here so the sidebar and Settings match the mute that is in force.
 */
export function useDoNotDisturbSync(): void {
  useEffect(
    () =>
      window.vrx.onDoNotDisturbChanged((event) => {
        // Main has saved this already, so it is no edit of its own. Edits still on
        // their way carry it, or they would turn it back.
        useSettingsStore.setState(({ settings, unsaved }) => ({
          settings: { ...settings, ...event },
          unsaved: unsaved && { ...unsaved, ...event }
        }))
      }),
    []
  )
}
