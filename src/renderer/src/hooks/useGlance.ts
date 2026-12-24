/**
 * What Wearing now and Latest invites have to show, for the platforms in the
 * global filter. A section with nothing is null: it is switched off in
 * Settings → Dashboard, or it is empty while "Hide empty sections"
 * (`dashboardHideEmpty`, on by default) lets it step aside. The layout packs
 * only the sections that have something, so a hidden one leaves no gap.
 *
 * Nothing here polls. The worn avatar comes from `useWornAvatar` (the Avatars
 * page's data when fresh, else one request per platform); invites come from
 * the socket-fed inbox that is already in memory.
 */
import { useMemo } from 'react'
import type { InboxItem } from '@shared/inbox'
import type { Platform } from '@shared/types'
import { useAvatarAccount } from '../queries/avatarLibrary'
import { useWornAvatar, type WornAvatarState } from '../queries/currentAvatar'
import { useInbox } from '../queries/inbox'
import { useSettingsStore } from '../stores/settings'
import { latestInvitePerPlatform } from '../utils/inbox'

export interface Glance {
  /** One row per signed-in platform. */
  wearing: { platform: Platform; state: WornAvatarState }[] | null
  /** The newest invite per platform, and how many there are in all. */
  invites: { latest: InboxItem[]; total: number } | null
}

export function useGlance(platforms: readonly Platform[]): Glance {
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
  const vrcWorn = useWornAvatar('vrchat', showWorn && signedIn.includes('vrchat'))
  const cvrWorn = useWornAvatar('chilloutvr', showWorn && signedIn.includes('chilloutvr'))
  // A platform that reported no worn avatar steps aside too; loading and
  // failures stay.
  const wearing = signedIn
    .map((platform) => ({ platform, state: platform === 'vrchat' ? vrcWorn : cvrWorn }))
    .filter(
      ({ state }) => !(hideEmpty && state.result?.ok === true && state.result.current === null)
    )
  return {
    wearing: showWorn && wearing.length > 0 ? wearing : null,
    invites: showInvites && !(hideEmpty && invites.latest.length === 0) ? invites : null
  }
}
