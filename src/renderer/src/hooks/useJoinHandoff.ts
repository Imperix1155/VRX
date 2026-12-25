import { useQuery } from '@tanstack/react-query'
import type { JoinHandoff, Platform } from '@shared/types'
import { useSettingsStore } from '../stores/settings'

/**
 * What a Join on `platform` would do now (main's `get-join-handoff`): start the
 * game, or reach the copy that is already open. Asked again for each `openId`
 * (one per dialog open) and when the open-game settings change. `'pending'`
 * while main checks (its process check is bounded), so a dialog can hold the
 * launch line's place without showing a picker that may turn into the
 * open-game note. Null with the setting off, or when the answer failed: callers
 * then show the launch copy, and main decides again when the Join happens.
 */
export function useJoinHandoff(platform: Platform, openId: number): JoinHandoff | 'pending' | null {
  const joinOpenGame = useSettingsStore((s) => s.settings.joinOpenGame)
  const vrchatOpenGameJoin = useSettingsStore((s) => s.settings.vrchatOpenGameJoin)
  const { data, isPending } = useQuery({
    queryKey: ['join-handoff', platform, openId, vrchatOpenGameJoin],
    queryFn: () => window.vrx.getJoinHandoff({ platform }),
    enabled: joinOpenGame,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    networkMode: 'always'
  })
  if (!joinOpenGame) return null
  return isPending ? 'pending' : (data ?? null)
}
