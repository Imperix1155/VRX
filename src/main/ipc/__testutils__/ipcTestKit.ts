import { expect, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { IpcInvokeChannel, IpcNotificationChannel } from '@shared/ipc'

/**
 * Electron's side of IPC for the tests: they register the real handlers and
 * ask as the window would. Import it before the handlers under test.
 */
const kit = vi.hoisted(() => ({
  answers: new Map<string, (event: unknown, sent: unknown) => Promise<unknown>>(),
  listeners: new Map<string, (event: unknown) => void>(),
  page: {},
  shell: { openExternal: vi.fn(), openPath: vi.fn() },
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  getAppMetrics: vi.fn(() => [] as unknown[]),
  getLogFilePath: vi.fn(() => '')
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '1.2.3', isPackaged: true, getAppMetrics: kit.getAppMetrics },
  shell: kit.shell,
  ipcMain: {
    handle: (channel: string, answer: (event: unknown, sent: unknown) => Promise<unknown>) =>
      kit.answers.set(channel, answer),
    on: (channel: string, hear: (event: unknown) => void) => kit.listeners.set(channel, hear)
  }
}))
vi.mock('../security', () => ({ isTrustedIpcSender: (frame: unknown) => frame === kit.page }))
vi.mock('../../logger', () => ({ default: kit.log, getLogFilePath: kit.getLogFilePath }))

export const { shell, log, getAppMetrics, getLogFilePath } = kit

/** What a request from VRX's own page looks like to a handler. */
export const event = { senderFrame: kit.page } as unknown as IpcMainInvokeEvent
/** The same from anywhere else. */
export const strangerEvent = { senderFrame: {} } as unknown as IpcMainInvokeEvent

export function ask(channel: IpcInvokeChannel, request?: unknown, from = event): Promise<unknown> {
  return kit.answers.get(channel)!(from, request)
}

export function tell(channel: IpcNotificationChannel, from = event): void {
  kit.listeners.get(channel)!(from)
}

/** The channel turns the request away for its shape. */
export async function expectRefused(channel: IpcInvokeChannel, request: unknown): Promise<void> {
  await expect(ask(channel, request)).rejects.toThrow(`Invalid ${channel} request`)
}
