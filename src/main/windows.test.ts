import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'

interface FakeWindow {
  isDestroyed: () => boolean
  webContents: { send: Mock }
}

const electron = vi.hoisted((): { windows: unknown[]; owner: unknown; open: Mock; save: Mock } => ({
  windows: [],
  owner: null,
  open: vi.fn(),
  save: vi.fn()
}))

vi.mock('electron', () => ({
  BrowserWindow: {
    getAllWindows: () => electron.windows,
    fromWebContents: () => electron.owner
  },
  dialog: { showOpenDialog: electron.open, showSaveDialog: electron.save }
}))

import { openWindows, pickPath, pickSavePath, sendToWindows } from './windows'

function fakeWindow(destroyed = false): FakeWindow {
  return { isDestroyed: () => destroyed, webContents: { send: vi.fn() } }
}

const asked = { sender: {} } as IpcMainInvokeEvent

beforeEach(() => {
  electron.windows = []
  electron.owner = null
  electron.open.mockReset()
  electron.save.mockReset()
})

describe('windows', () => {
  it('pushes to every open window and skips one being torn down', () => {
    const first = fakeWindow()
    const gone = fakeWindow(true)
    const second = fakeWindow()
    electron.windows = [first, gone, second]

    sendToWindows('identity-boundary', { platform: 'vrchat' })
    sendToWindows('inbox-changed')

    for (const window of [first, second]) {
      expect(window.webContents.send.mock.calls).toEqual([
        ['identity-boundary', { platform: 'vrchat' }],
        ['inbox-changed']
      ])
    }
    expect(gone.webContents.send).not.toHaveBeenCalled()
    expect(openWindows()).toEqual([first, second])
  })

  it.each([
    ['Open', pickPath, electron.open, { filePaths: ['/a/file', '/a/other'] }],
    ['Save', pickSavePath, electron.save, { filePath: '/a/file' }]
  ])('shows the %s box over the window that asked', async (_name, pick, box, chosen) => {
    const options = { title: 'Pick' }
    box.mockResolvedValue({ canceled: false, ...chosen })
    electron.owner = fakeWindow()
    await expect(pick(asked, options)).resolves.toBe('/a/file')
    expect(box).toHaveBeenLastCalledWith(electron.owner, options)

    electron.owner = null
    await expect(pick(asked, options)).resolves.toBe('/a/file')
    expect(box).toHaveBeenLastCalledWith(options)
  })

  it.each([
    ['Open', pickPath, electron.open, { filePaths: [] }],
    ['Save', pickSavePath, electron.save, { filePath: '' }]
  ])('answers null when the %s box was closed or chose nothing', async (_name, pick, box, none) => {
    box.mockResolvedValue({ canceled: true, ...none })
    await expect(pick(asked, {})).resolves.toBeNull()
    box.mockResolvedValue({ canceled: false, ...none })
    await expect(pick(asked, {})).resolves.toBeNull()
  })
})
