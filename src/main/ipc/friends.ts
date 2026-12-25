import { ipcMain } from 'electron'
import type { IpcInvoke } from '@shared/ipc'
import { PLATFORMS } from '@shared/types'
import {
  CircuitOpenError,
  RateLimitError,
  RequestQueueFullError
} from '../services/adapters/errors'
import type { FriendLists } from '../services/friendLists'
import { isTrustedIpcSender } from './security'

const VALID_PLATFORMS: ReadonlySet<unknown> = new Set(PLATFORMS)

export function registerFriendsHandlers(friendLists: Pick<FriendLists, 'read'>): void {
  ipcMain.handle('get-friends', async (event, req: IpcInvoke['get-friends']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    if (!req || !VALID_PLATFORMS.has(req.platform)) throw new Error('Invalid platform')
    try {
      return await friendLists.read(req.platform)
    } catch (error) {
      // Error properties do not survive Electron's invoke wrapping. Reuse the
      // preload-normalized marker that the query client never retries.
      // A paused platform (three failures in a row) is the same kind of local
      // refusal: retrying inside the pause sends nothing and only spins Retry.
      if (
        error instanceof RateLimitError ||
        error instanceof RequestQueueFullError ||
        error instanceof CircuitOpenError
      ) {
        throw new Error('rate_limited', { cause: error })
      }
      throw error
    }
  })
}
