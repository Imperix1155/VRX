/**
 * Start with your computer: what the operating system's startup list says
 * (main's `get-login-item`), so Settings can tell the user when their choice
 * did not take. Local IPC only. Read after the setting has been saved, never
 * while a save is still on its way, so the answer is about the saved choice.
 */
import { useQuery } from '@tanstack/react-query'
import type { LoginItemStatus } from '@shared/ipc'
import type { StartWithComputer } from '@shared/types'
import { useSettingsStore } from '../stores/settings'

export const loginItemQueryKey = ['login-item'] as const

/** What Settings says under the row, or null when the computer matches the choice. */
export type LoginItemProblem = 'not-applied' | 'still-on' | 'unavailable'

/** Pure: the mismatch between the saved choice and the computer, if any. */
export function loginItemProblem(
  choice: StartWithComputer,
  status: LoginItemStatus | null
): LoginItemProblem | null {
  if (status === null) return null
  const wanted = choice !== 'off'
  if (status === 'unavailable') return wanted ? 'unavailable' : null
  if (wanted && status === 'off') return 'not-applied'
  if (!wanted && status === 'on') return 'still-on'
  return null
}

export function useLoginItemProblem(choice: StartWithComputer): LoginItemProblem | null {
  const unsaved = useSettingsStore((s) => s.dirty || s.saving)
  const { data } = useQuery({
    // Keyed by the choice: a new choice never shows the last one's answer.
    queryKey: [...loginItemQueryKey, choice],
    queryFn: () => window.vrx.getLoginItem(),
    enabled: !unsaved,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnReconnect: false,
    networkMode: 'always'
  })
  return unsaved ? null : loginItemProblem(choice, data ?? null)
}
