import {
  BrowserWindow,
  dialog,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import type { IpcEvents } from '@shared/ipc'

/** Every open window. One being torn down can still be listed, so it is left out. */
export function openWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed())
}

/** Push to every open window on a typed event channel. */
export function sendToWindows<Channel extends keyof IpcEvents>(
  channel: Channel,
  ...payload: IpcEvents[Channel] extends void ? [] : [IpcEvents[Channel]]
): void {
  for (const window of openWindows()) window.webContents.send(channel, ...payload)
}

/** The system's Open box over the window that asked: the chosen path, or null. */
export async function pickPath(
  event: IpcMainInvokeEvent,
  options: OpenDialogOptions
): Promise<string | null> {
  const owner = BrowserWindow.fromWebContents(event.sender)
  const picked = owner
    ? await dialog.showOpenDialog(owner, options)
    : await dialog.showOpenDialog(options)
  return picked.canceled ? null : (picked.filePaths[0] ?? null)
}

/** The system's Save box over the window that asked: the chosen path, or null. */
export async function pickSavePath(
  event: IpcMainInvokeEvent,
  options: SaveDialogOptions
): Promise<string | null> {
  const owner = BrowserWindow.fromWebContents(event.sender)
  const picked = owner
    ? await dialog.showSaveDialog(owner, options)
    : await dialog.showSaveDialog(options)
  return picked.canceled ? null : picked.filePath || null
}
