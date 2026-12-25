import { Notification as NativeNotification } from 'electron'
import type { InboxItem } from '@shared/inbox'
import type { FriendAlertKind } from '@shared/alertPicks'
import { alertsMuted } from '@shared/doNotDisturb'
import type { OwnStatus } from '@shared/ownProfile'
import type { Settings } from '@shared/settings'
import type { Platform } from '@shared/types'
import type { FriendAlert } from './services/friendAlerts'
import type { FriendAlertPicks } from './services/friendAlertPicks'
import { mt } from './i18n'

const INSTANCE_LABEL_SUFFIX = /\s*\(#[^)]*\)\s*$/
const MAX_RETAINED_FRIEND_NOTIFICATIONS = 20
const FRIEND_NOTIFICATION_RETENTION_MS = 60_000

/** A new inbox row. Clicking it just brings VRX forward. */
export interface InboxAlert {
  type: 'inbox'
  item: InboxItem
}

export type NativeAlert = FriendAlert | InboxAlert

export interface NotificationPresentation {
  title: string
  body: string
}

export interface FriendNotificationOptions {
  icon: string
  focusMainWindow: () => void
  /** Open Hot Instances so the clicked alert's platform is in view. */
  focusDashboard: (platform: Platform) => void
  logFailure: () => void
}

const strippedWorldName = (worldName: string | null): string =>
  worldName?.replace(INSTANCE_LABEL_SUFFIX, '').trim() ?? ''

function inboxPresentation(item: InboxItem): NotificationPresentation {
  // A missing name reads as "Someone" rather than leaving a blank.
  const name = item.senderName ?? mt('notify.inbox.someone')
  switch (item.kind) {
    case 'invite': {
      const worldName = strippedWorldName(item.worldName)
      return {
        title: mt('notify.invite.title'),
        body:
          worldName === ''
            ? mt('notify.invite.bodyNoWorld', { name })
            : mt('notify.invite.body', { name, world: worldName })
      }
    }
    case 'invite-request':
      return {
        title: mt('notify.inviteRequest.title'),
        body: mt('notify.inviteRequest.body', { name })
      }
    case 'friend-request':
      return {
        title: mt('notify.friendRequest.title'),
        body: mt('notify.friendRequest.body', { name })
      }
  }
}

export function notificationPresenter(alert: NativeAlert): NotificationPresentation {
  switch (alert.type) {
    case 'inbox':
      return inboxPresentation(alert.item)
    case 'online':
      return {
        title: mt('notify.online.title'),
        body: mt('notify.online.body', { name: alert.displayName })
      }
    case 'in-game': {
      const worldName = strippedWorldName(alert.worldName)
      return {
        title: mt('notify.inGame.title'),
        body:
          worldName === ''
            ? mt('notify.inGame.bodyNoWorld', { name: alert.displayName })
            : mt('notify.inGame.body', { name: alert.displayName, world: worldName })
      }
    }
    case 'offline':
      return {
        title: mt('notify.offline.title'),
        body: mt('notify.offline.body', { name: alert.displayName })
      }
    case 'hot-instance': {
      const worldName = strippedWorldName(alert.worldName)
      const count = alert.friendCount
      const one = count === 1
      return {
        title: mt('notify.hot.title'),
        body:
          worldName === ''
            ? mt(one ? 'notify.hot.bodyNoWorld_one' : 'notify.hot.bodyNoWorld_other', { count })
            : mt(one ? 'notify.hot.body_one' : 'notify.hot.body_other', {
                count,
                world: worldName
              })
      }
    }
  }
}

export function createFriendNotificationNotifier({
  icon,
  focusMainWindow,
  focusDashboard,
  logFailure
}: FriendNotificationOptions): (alert: NativeAlert) => void {
  const retained = new Map<NativeNotification, ReturnType<typeof setTimeout> | null>()

  const release = (notification: NativeNotification): void => {
    const timer = retained.get(notification)
    if (timer !== undefined && timer !== null) clearTimeout(timer)
    retained.delete(notification)
  }

  return (alert): void => {
    if (!NativeNotification.isSupported()) return

    try {
      const { title, body } = notificationPresenter(alert)
      const notification = new NativeNotification({ title, body, icon })
      const hot = alert.type === 'hot-instance'
      notification.on('click', hot ? () => focusDashboard(alert.platform) : focusMainWindow)
      const cleanup = (): void => release(notification)
      notification.on('close', (details) => {
        // A hot alert that timed out still sits in the notification centre, and
        // only its own click handler opens Hot Instances (the generic
        // activation handler just focuses the window), so keep it alive. The
        // 20-entry cap still bounds what is kept.
        if (hot && details?.reason === 'timedOut') return
        cleanup()
      })
      notification.once('failed', () => {
        logFailure()
        cleanup()
      })
      let cleanupTimer: ReturnType<typeof setTimeout> | null = null
      if (!hot) {
        cleanupTimer = setTimeout(cleanup, FRIEND_NOTIFICATION_RETENTION_MS)
        cleanupTimer.unref()
      }
      retained.set(notification, cleanupTimer)
      if (retained.size > MAX_RETAINED_FRIEND_NOTIFICATIONS) {
        const oldest = retained.keys().next().value
        if (oldest !== undefined) release(oldest)
      }
      try {
        notification.show()
      } catch (error) {
        cleanup()
        throw error
      }
    } catch {
      logFailure()
    }
  }
}

const FRIEND_ALERT_SETTING = {
  online: 'notifyFriendOnline',
  'in-game': 'notifyFriendInGame',
  offline: 'notifyFriendOffline'
} as const satisfies Record<FriendAlertKind, keyof Settings>

/** Whether the user asked for this alert at all. */
function isWanted(alert: NativeAlert, settings: Settings, picks: FriendAlertPicks): boolean {
  switch (alert.type) {
    case 'inbox':
      // Invites and invite requests share one switch.
      return alert.item.kind === 'friend-request'
        ? settings.notifyFriendRequests
        : settings.notifyInvites
    case 'hot-instance':
      // The Dashboard's Hot Instances switch only hides that section.
      return settings.notifyHotInstance
    default: {
      const { type, platform, platformUserId } = alert
      return (
        settings[FRIEND_ALERT_SETTING[type]] &&
        (settings.friendAlertScope === 'everyone' || picks.isPicked(platform, platformUserId)) &&
        picks.isTypeEnabled(platform, platformUserId, type)
      )
    }
  }
}

/**
 * The one gate in front of desktop notifications and the VR overlay. It reads
 * the settings at each alert, so a switch just changed applies to the next one,
 * and answers whether the alert went out. An alert the user did not ask for
 * never does. Do not disturb, also when it follows the user's status, holds
 * back the rest, except about friends who may go past it. The Settings test
 * button does not come through here.
 */
export function createShowAlert(options: {
  getSettings: () => Settings
  ownStatus: () => OwnStatus | null
  now: () => number
  picks: FriendAlertPicks
  deliver: (alert: NativeAlert) => void
}): (alert: NativeAlert) => boolean {
  const { picks } = options
  return (alert) => {
    const settings = options.getSettings()
    if (!isWanted(alert, settings, picks)) return false
    const isMuted = alertsMuted({
      ...settings,
      ownStatus: options.ownStatus(),
      now: options.now()
    })
    const mayPass =
      'platformUserId' in alert && picks.bypassesDoNotDisturb(alert.platform, alert.platformUserId)
    if (isMuted && !mayPass) return false
    options.deliver(alert)
    return true
  }
}
