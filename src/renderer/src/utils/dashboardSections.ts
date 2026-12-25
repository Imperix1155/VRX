import type { DashboardBlock, DashboardSpan } from '@shared/dashboardLayout'
import type { Settings } from '@shared/settings'
import type { DashboardSection, Platform } from '@shared/types'
import type { Translate } from '../i18n/translate'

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

/** What each block width is called while the Dashboard is arranged. */
export const WIDTH_KEYS: Readonly<Record<DashboardSpan, string>> = {
  2: 'reorder.width.2',
  3: 'reorder.width.3',
  4: 'reorder.width.4',
  6: 'reorder.width.6'
}

/** A section's name, or the number row's, which has no setting. */
export function blockName(block: DashboardBlock, t: Translate): string {
  return t(block === 'stats' ? 'reorder.stats' : SECTION_SETTINGS[block].labelKey)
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
