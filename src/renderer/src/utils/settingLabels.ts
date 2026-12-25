/** Words for setting values that Settings and the welcome setup both offer. */
import type { BackgroundGlow, LabelScheme } from '@shared/types'
import type { Settings } from '@shared/settings'

export const GLOW_LABEL_KEYS: Record<BackgroundGlow, string> = {
  off: 'settings.backgroundGlow.off',
  muted: 'settings.backgroundGlow.muted',
  standard: 'settings.backgroundGlow.standard',
  vivid: 'settings.backgroundGlow.vivid'
}

export const SCHEME_LABEL_KEYS: Record<LabelScheme, string> = {
  vrchat: 'settings.labelScheme.vrchat',
  chilloutvr: 'settings.labelScheme.chilloutvr',
  'platform-native': 'settings.labelScheme.platformNative'
}

/** The alert switches, in order. Who alerts you limits the `friend` ones; the
 *  `hot` and `inbox` ones cover everyone. */
export const ALERT_SWITCHES = [
  {
    setting: 'notifyFriendOnline',
    group: 'friend',
    labelKey: 'settings.notifications.online.label',
    noteKey: 'settings.notifications.online.description',
    ariaKey: 'settings.notifications.online.aria'
  },
  {
    setting: 'notifyFriendInGame',
    group: 'friend',
    labelKey: 'settings.notifications.inGame.label',
    noteKey: 'settings.notifications.inGame.description',
    ariaKey: 'settings.notifications.inGame.aria'
  },
  {
    setting: 'notifyFriendOffline',
    group: 'friend',
    labelKey: 'settings.notifications.offline.label',
    noteKey: 'settings.notifications.offline.description',
    ariaKey: 'settings.notifications.offline.aria'
  },
  {
    setting: 'notifyHotInstance',
    group: 'hot',
    labelKey: 'settings.notifications.hotInstance.label',
    noteKey: 'settings.notifications.hotInstance.description',
    ariaKey: 'settings.notifications.hotInstance.aria'
  },
  {
    // Invites and invite requests share one switch; friend requests have their own.
    setting: 'notifyInvites',
    group: 'inbox',
    labelKey: 'settings.notifications.invites.label',
    noteKey: 'settings.notifications.invites.description',
    ariaKey: 'settings.notifications.invites.aria'
  },
  {
    setting: 'notifyFriendRequests',
    group: 'inbox',
    labelKey: 'settings.notifications.friendRequests.label',
    noteKey: 'settings.notifications.friendRequests.description',
    ariaKey: 'settings.notifications.friendRequests.aria'
  }
] as const satisfies ReadonlyArray<{
  setting: keyof Settings
  group: 'friend' | 'hot' | 'inbox'
  labelKey: string
  noteKey: string
  ariaKey: string
}>
