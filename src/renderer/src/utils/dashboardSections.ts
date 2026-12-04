import type { Settings } from '@shared/settings'
import type { DashboardSection, Platform } from '@shared/types'

type ShowSetting = keyof Pick<
  Settings,
  | 'dashboardQuickLaunch'
  | 'dashboardWearingNow'
  | 'dashboardInvites'
  | 'dashboardPopularNow'
  | 'hotInstancesEnabled'
>

/** Each Dashboard section's name and the setting that shows it, for
 *  Settings → Dashboard and the welcome setup's summary. */
export const SECTION_SETTINGS: Readonly<
  Record<DashboardSection, { labelKey: string; setting: ShowSetting }>
> = {
  'quick-launch': {
    labelKey: 'settings.dashboard.quickLaunch.label',
    setting: 'dashboardQuickLaunch'
  },
  'wearing-now': {
    labelKey: 'settings.dashboard.wearingNow.label',
    setting: 'dashboardWearingNow'
  },
  invites: { labelKey: 'settings.dashboard.invites.label', setting: 'dashboardInvites' },
  popular: { labelKey: 'settings.dashboard.popular.label', setting: 'dashboardPopularNow' },
  hot: { labelKey: 'settings.dashboard.hot.label', setting: 'hotInstancesEnabled' }
}

/** Platforms that get a launch button: signed in, or a check that is failing. */
export function quickLaunchPlatforms(
  platforms: readonly Platform[],
  auth: Readonly<Record<Platform, string | undefined>>
): Platform[] {
  return platforms.filter((platform) => {
    const state = auth[platform]
    return state === 'authenticated' || state === 'error'
  })
}
