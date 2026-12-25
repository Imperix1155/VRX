import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import type { z } from 'zod'
import type { IpcInvoke, IpcInvokeChannel, IpcNotificationChannel } from '@shared/ipc'
import { ipcRateLimitDenial, withinBudget } from './rate-limit'
import { isTrustedIpcSender } from './security'

/**
 * Answers a channel the window asks on. Every request comes through here: only
 * VRX's own page is answered, as often as the channel's budget allows, and
 * `answer` gets a request only in the channel's shape.
 */
export function handle<K extends IpcInvokeChannel>(
  channel: K,
  shape: z.ZodType<IpcInvoke[K]['req']>,
  answer: (
    request: IpcInvoke[K]['req'],
    event: IpcMainInvokeEvent
  ) => IpcInvoke[K]['res'] | Promise<IpcInvoke[K]['res']>
): void {
  const isAllowed = withinBudget(channel)
  ipcMain.handle(channel, async (event, sent: unknown) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    if (!isAllowed(sent)) return ipcRateLimitDenial(channel)
    const request = shape.safeParse(sent)
    if (!request.success) throw new Error(`Invalid ${channel} request`)
    return answer(request.data, event)
  })
}

/** Hears what the window only tells. Anyone else, or too often, is ignored. */
export function listen(channel: IpcNotificationChannel, hear: (event: IpcMainEvent) => void): void {
  const isAllowed = withinBudget(channel)
  ipcMain.on(channel, (event) => {
    if (isTrustedIpcSender(event.senderFrame) && isAllowed()) hear(event)
  })
}
