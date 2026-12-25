import { z } from 'zod'
import type { InstanceActionResult } from '@shared/ipc'
import type { InstanceInfo, JoinMode, Platform } from '@shared/types'
import { isFriendJoinable } from '@shared/joinability'
import { hotInstanceKey } from '@shared/hotInstanceKey'
import log from '../logger'
import type { AccountSession } from '../services/accountSession'
import type { IPlatformAdapter } from '../services/adapters/IPlatformAdapter'
import type { GameHandoff } from '../services/gameHandoff'
import type { InboxService } from '../services/inbox'
import type { FriendLists } from '../services/friendLists'
import type { JoinCoordinator } from '../services/joinCoordinator'
import { handle } from './handle'
import { joinMode, platform, platformRequest } from './schemas'
import { isAllowedLaunchUrl } from './url-allowlist'

const targetPart = z.string().min(1).max(2_048)
const joinRequest = z.strictObject({
  platform,
  friendId: z.string().min(1).max(128),
  mode: joinMode,
  expectedTarget: z.strictObject({ worldId: targetPart, instanceId: targetPart })
})
const inviteRequest = z.strictObject({
  platform,
  /** `invite:<platform record ID>`, as `InboxService` issues it. */
  id: z
    .string()
    .max(160)
    .regex(/^invite:[A-Za-z0-9_:.-]+$/),
  mode: joinMode
})

export interface InstanceHandlerOptions {
  isJoinAllowed: () => boolean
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
  const { accountSession, gameHandoff, inbox, isJoinAllowed, joinCoordinator } = options
  const denied = (
    platform: Platform,
    reason: Exclude<InstanceActionResult, { ok: true }>['reason']
  ): InstanceActionResult => {
    log.warn('instance action denied', { platform, reason })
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

  handle('join-instance', joinRequest, ({ platform, friendId, mode, expectedTarget }) => {
    if (!isJoinAllowed()) return denied(platform, 'joining-disabled')
    const located = friendLists.locate(platform, friendId)
    if (!located.ok) return denied(platform, located.reason)
    if (!isFriendJoinable(located.friend)) return denied(platform, 'not-joinable')

    // The place the page expected is only compared, never opened.
    const { instance } = located.friend
    if (hotInstanceKey(platform, instance) !== hotInstanceKey(platform, expectedTarget)) {
      return denied(platform, 'target-changed')
    }
    return join(adapters[platform], instance, mode, friendId)
  })

  // Join the instance an invite row leads to. The row's location was read and
  // shape-checked by the platform pipeline and never left main; the renderer
  // only names the row. From there it is the same path as a friend's Join.
  handle('join-invite', inviteRequest, ({ platform, id, mode }) => {
    if (!isJoinAllowed()) return denied(platform, 'joining-disabled')
    // Gone (hidden, replaced, or another account's), or it named no instance.
    const target = inbox.inviteTarget(platform, id)
    if (target === null) return denied(platform, 'stale')
    return join(adapters[platform], inviteInstance(target.location), mode, target.senderId)
  })

  handle('get-join-handoff', platformRequest, ({ platform }) => gameHandoff.preview(platform))
}
