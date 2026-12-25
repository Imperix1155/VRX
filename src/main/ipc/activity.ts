import { ipcMain } from 'electron'
import { z } from 'zod'
import {
  ACTIVITY_FILTERS,
  ACTIVITY_SEARCH_MAX_LENGTH,
  type ActivityEntry,
  type FriendHistoryFacts,
  type HistoryList
} from '@shared/activity'
import { ACTIVITY_MAX_SAVED_ROWS } from '@shared/constants'
import type { InstanceVisit, InstanceVisitPerson } from '@shared/instanceLog'
import type { IpcInvoke } from '@shared/ipc'
import type { History } from '../services/history'
import { platform, platformId } from './schemas'
import { isTrustedIpcSender } from './security'

const platforms = z
  .array(platform)
  .min(1)
  .refine((named) => new Set(named).size === named.length)
const filter = z.enum(ACTIVITY_FILTERS)
/** One friend, or a linked person's two accounts. */
const friends = z
  .array(z.strictObject({ platform, friendId: platformId }))
  .min(1)
  .max(2)
const moment = z.number().int()
const listRequest = z.strictObject({
  platforms,
  query: z
    .strictObject({
      text: z.string().trim().max(ACTIVITY_SEARCH_MAX_LENGTH).optional(),
      from: moment.optional(),
      to: moment.optional()
    })
    .optional(),
  count: z.number().int().min(1).max(ACTIVITY_MAX_SAVED_ROWS)
})
const activityRequest = listRequest.extend({ filter, friends: friends.optional() })
const friendsRequest = z.strictObject({ friends })
const visitRequest = z.strictObject({ platform, visitId: z.number().int().positive() })
const clearActivityRequest = z.strictObject({ platforms, filter })
const clearRoomsRequest = z.strictObject({ platforms })

/** Main owns the lists. A request names platforms and what to look for, and
 *  main reads it for the accounts signed in right now, never for one the
 *  renderer names. Clear names only what the page shows (one or two platforms
 *  and the Show kind), never an entry. */
export function registerActivityHandlers(history: History): void {
  ipcMain.handle(
    'get-activity',
    (event, req: IpcInvoke['get-activity']['req']): HistoryList<ActivityEntry> => {
      if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
      return history.activity.list(activityRequest.parse(req))
    }
  )

  ipcMain.handle(
    'get-friend-history',
    (event, req: IpcInvoke['get-friend-history']['req']): FriendHistoryFacts[] => {
      if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
      const parsed = friendsRequest.parse(req)
      return parsed.friends.map((friend) => history.friendFacts(friend.platform, friend.friendId))
    }
  )

  ipcMain.handle(
    'get-instance-visits',
    (event, req: IpcInvoke['get-instance-visits']['req']): HistoryList<InstanceVisit> => {
      if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
      return history.rooms.list(listRequest.parse(req))
    }
  )

  ipcMain.handle(
    'get-instance-visit-people',
    (event, req: IpcInvoke['get-instance-visit-people']['req']): InstanceVisitPerson[] => {
      if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
      const parsed = visitRequest.parse(req)
      return history.rooms.people(parsed.platform, parsed.visitId)
    }
  )

  ipcMain.handle(
    'clear-instance-log',
    (event, req: IpcInvoke['clear-instance-log']['req']): void => {
      if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
      history.clearRooms(clearRoomsRequest.parse(req).platforms)
    }
  )

  ipcMain.handle('clear-activity', (event, req: IpcInvoke['clear-activity']['req']): void => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = clearActivityRequest.parse(req)
    history.clearActivity(parsed.platforms, parsed.filter)
  })
}
