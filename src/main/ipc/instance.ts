import { ipcMain } from 'electron'
import type { InstanceActionResult, IpcInvoke } from '@shared/ipc'
import { PLATFORMS, type JoinMode, type Platform } from '@shared/types'
import { isFriendJoinable } from '@shared/joinability'
import { hotInstanceKey } from '@shared/hotInstanceKey'
import type { InstanceInfo } from '@shared/types'
import type { AccountSession } from '../services/accountSession'
import type { IPlatformAdapter } from '../services/adapters/IPlatformAdapter'
import type { GameHandoff } from '../services/gameHandoff'
import type { InboxService } from '../services/inbox'
import type { FriendLists } from '../services/friendLists'
import { isTrustedIpcSender } from './security'
import { isAllowedLaunchUrl } from './url-allowlist'
import type { JoinCoordinator } from '../services/joinCoordinator'

const VALID_PLATFORMS: ReadonlySet<unknown> = new Set(PLATFORMS)
const VALID_JOIN_MODES = new Set<JoinMode>(['desktop', 'vr'])
const MAX_TARGET_FIELD_LENGTH = 2_048
const MAX_FRIEND_ID_LENGTH = 128
/** `invite:<platform record ID>`, as `InboxService` issues it. */
const MAX_INVITE_ROW_ID_LENGTH = 160
const INVITE_ROW_ID_PATTERN = /^invite:[A-Za-z0-9_:.-]+$/

export interface InstanceHandlerOptions {
  isJoinAllowed: () => boolean
  log: (message: 'instance action denied', meta: { platform: Platform; reason: string }) => void
  joinCoordinator: JoinCoordinator
  /** Launch, or reach the game that is already open. */
  gameHandoff: GameHandoff
  /** Fences a Join to the account that started it. */
  accountSession: Pick<AccountSession, 'accountId'>
  /** Where invite rows lead. */
  inbox: Pick<InboxService, 'inviteTarget'>
}

/** An invite names a place and nothing else; the launch link needs no more. */
function inviteInstance(location: { worldId: string; instanceId: string }): InstanceInfo {
  return {
    worldId: location.worldId,
    instanceId: location.instanceId,
    worldName: null,
    thumbnailUrl: null,
    type: 'invite',
    openness: 'invite',
    opennessUnknown: true,
    isGroup: false,
    groupName: null,
    groupId: null,
    groupImageUrl: null,
    region: null,
    userCount: null
  }
}

export function registerInstanceHandlers(
  adapters: Record<Platform, IPlatformAdapter>,
  friendLists: Pick<FriendLists, 'locate'>,
  options: InstanceHandlerOptions
): void {
  const { accountSession, gameHandoff, inbox, isJoinAllowed, joinCoordinator, log } = options
  const denied = (
    platform: Platform,
    reason: Exclude<InstanceActionResult, { ok: true }>['reason']
  ): InstanceActionResult => {
    log('instance action denied', { platform, reason })
    return { ok: false, reason }
  }
  /** Capture the signed-in account now; the check fails once it changes. */
  const accountFence = (platform: Platform): (() => boolean) => {
    const start = accountSession.accountId(platform)
    return () => start !== null && accountSession.accountId(platform) === start
  }
  /** Opens a place main itself knows. Neither the place nor the link comes from the page. */
  const join = async (
    adapter: IPlatformAdapter,
    instance: InstanceInfo,
    mode: JoinMode,
    personId: string
  ): Promise<InstanceActionResult> => {
    const { platform } = adapter
    const url = adapter.buildJoinUrl(instance, mode)
    if (url === null || !isAllowedLaunchUrl(url)) return denied(platform, 'invalid-url')
    const stillCurrent = accountFence(platform)
    if (!stillCurrent()) return denied(platform, 'stale')
    const permit = joinCoordinator.acquire(platform, hotInstanceKey(platform, instance), personId)
    if (!permit) return denied(platform, 'cooldown')
    try {
      const result = await gameHandoff.deliver(
        platform,
        url,
        () => adapter.selfInvite(`${instance.worldId}:${instance.instanceId}`),
        stillCurrent
      )
      if (!result.ok) {
        // An invite that went out and failed still waits out the cooldown.
        if (result.reason === 'invite-failed') permit.complete()
        return denied(platform, result.reason)
      }
      permit.complete()
      return { ok: true, handoff: result.handoff }
    } finally {
      permit.release()
    }
  }

  ipcMain.handle('join-instance', async (event, req: IpcInvoke['join-instance']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    if (
      !req ||
      !VALID_PLATFORMS.has(req.platform) ||
      typeof req.friendId !== 'string' ||
      !req.friendId ||
      req.friendId.length > MAX_FRIEND_ID_LENGTH ||
      !VALID_JOIN_MODES.has(req.mode) ||
      typeof req.expectedTarget !== 'object' ||
      req.expectedTarget === null ||
      typeof req.expectedTarget.worldId !== 'string' ||
      typeof req.expectedTarget.instanceId !== 'string' ||
      !req.expectedTarget.worldId ||
      !req.expectedTarget.instanceId ||
      req.expectedTarget.worldId.length > MAX_TARGET_FIELD_LENGTH ||
      req.expectedTarget.instanceId.length > MAX_TARGET_FIELD_LENGTH
    ) {
      throw new Error('Invalid join-instance request')
    }
    if (!isJoinAllowed()) return denied(req.platform, 'joining-disabled')
    const located = friendLists.locate(req.platform, req.friendId)
    if (!located.ok) return denied(req.platform, located.reason)
    if (!isFriendJoinable(located.friend)) return denied(req.platform, 'not-joinable')

    // The place the page expected is only compared, never opened.
    const { instance } = located.friend
    const { expectedTarget } = req
    if (hotInstanceKey(req.platform, instance) !== hotInstanceKey(req.platform, expectedTarget)) {
      return denied(req.platform, 'target-changed')
    }
    return join(adapters[req.platform], instance, req.mode, req.friendId)
  })

  // Join the instance an invite row leads to. The row's location was read and
  // shape-checked by the platform pipeline and never left main; the renderer
  // only names the row. From there it is the same path as a friend's Join.
  ipcMain.handle('join-invite', async (event, req: IpcInvoke['join-invite']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    if (
      !req ||
      !VALID_PLATFORMS.has(req.platform) ||
      typeof req.id !== 'string' ||
      req.id.length > MAX_INVITE_ROW_ID_LENGTH ||
      !INVITE_ROW_ID_PATTERN.test(req.id) ||
      !VALID_JOIN_MODES.has(req.mode)
    ) {
      throw new Error('Invalid join-invite request')
    }
    if (!isJoinAllowed()) return denied(req.platform, 'joining-disabled')
    // Gone (hidden, replaced, or another account's), or it named no instance.
    const target = inbox.inviteTarget(req.platform, req.id)
    if (target === null) return denied(req.platform, 'stale')
    return join(adapters[req.platform], inviteInstance(target.location), req.mode, target.senderId)
  })

  ipcMain.handle('get-join-handoff', async (event, req: IpcInvoke['get-join-handoff']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    if (!req || !VALID_PLATFORMS.has(req.platform))
      throw new Error('Invalid get-join-handoff request')
    return gameHandoff.preview(req.platform)
  })
}
