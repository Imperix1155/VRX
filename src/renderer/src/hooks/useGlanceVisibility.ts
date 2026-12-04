/**
 * Whether Wearing now and Latest invites have anything to put on the
 * dashboard. The layout packs only the sections this reports, so a hidden
 * one does not leave a gap. `DashboardGlance` renders from the same rules.
 */
import { useMemo } from 'react'
import type { Platform } from '@shared/types'
import { useAvatarAccount } from '../queries/avatarLibrary'
import { useWornAvatar } from '../queries/currentAvatar'
import { useInbox } from '../queries/inbox'
import { useSettingsStore } from '../stores/settings'
import { latestInvitePerPlatform } from '../utils/inbox'

export function useGlanceVisibility(platforms: readonly Platform[]): {
  wearing: boolean
  invites: boolean
} {
  const showWorn = useSettingsStore((s) => s.settings.dashboardWearingNow)
  const showInvites = useSettingsStore((s) => s.settings.dashboardInvites)
  const hideEmpty = useSettingsStore((s) => s.settings.dashboardHideEmpty)
  const inbox = useInbox()
  const invites = useMemo(
    () => latestInvitePerPlatform(inbox.data?.items ?? [], platforms),
    [inbox.data, platforms]
  )
  const vrcAccount = useAvatarAccount('vrchat')
  const cvrAccount = useAvatarAccount('chilloutvr')
  const signedIn = platforms.filter(
    (platform) => (platform === 'vrchat' ? vrcAccount : cvrAccount) !== null
  )
  const wornShown = showWorn && signedIn.length > 0
  const vrcWorn = useWornAvatar('vrchat', wornShown && signedIn.includes('vrchat'))
  const cvrWorn = useWornAvatar('chilloutvr', wornShown && signedIn.includes('chilloutvr'))
  const wornRows = signedIn.filter((platform) => {
    const state = platform === 'vrchat' ? vrcWorn : cvrWorn
    return !(hideEmpty && state.result?.ok === true && state.result.current === null)
  })
  return {
    wearing: wornShown && wornRows.length > 0,
    invites: showInvites && !(hideEmpty && invites.latest.length === 0)
  }
}
