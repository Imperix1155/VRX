import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppBackgroundStore } from '../services/appBackground'
import { ask, event, expectRefused } from './__testutils__/ipcTestKit'
import { registerAppBackgroundHandlers } from './app-background'

const PICTURE = 'data:image/jpeg;base64,AA'
const store = {
  load: vi.fn<AppBackgroundStore['load']>(),
  importFrom: vi.fn<AppBackgroundStore['importFrom']>(),
  clear: vi.fn<AppBackgroundStore['clear']>()
}
const pickFile = vi.fn<() => Promise<string | null>>()

beforeEach(() => {
  vi.resetAllMocks()
  store.load.mockResolvedValue(null)
  store.importFrom.mockResolvedValue({ ok: true, dataUrl: PICTURE })
  pickFile.mockResolvedValue('/pictures/sunset.jpg')
  registerAppBackgroundHandlers(store, pickFile)
})

describe('the background picture', () => {
  it('is the kept one, or none', async () => {
    expect(await ask('get-app-background')).toBeNull()
    store.load.mockResolvedValue(PICTURE)
    expect(await ask('get-app-background')).toBe(PICTURE)
  })

  it('comes only from the file picked in the dialog', async () => {
    await expectRefused('choose-app-background', { path: '/etc/passwd' })
    expect(await ask('choose-app-background')).toEqual({ ok: true, dataUrl: PICTURE })
    expect(pickFile).toHaveBeenCalledExactlyOnceWith(event)
    expect(store.importFrom).toHaveBeenCalledExactlyOnceWith('/pictures/sunset.jpg')
  })

  it('stays as it is after a cancelled dialog', async () => {
    pickFile.mockResolvedValue(null)
    expect(await ask('choose-app-background')).toEqual({ ok: false, reason: 'cancelled' })
    expect(store.importFrom).not.toHaveBeenCalled()
  })

  it('is picked in one dialog, however often the button is pressed', async () => {
    const dialog = Promise.withResolvers<string | null>()
    pickFile.mockReturnValueOnce(dialog.promise)
    const presses = [ask('choose-app-background'), ask('choose-app-background')]
    dialog.resolve(null)
    await Promise.all(presses)
    expect(pickFile).toHaveBeenCalledOnce()
    await ask('choose-app-background')
    expect(pickFile).toHaveBeenCalledTimes(2)
  })

  it('says it could not be read when the dialog fails', async () => {
    pickFile.mockRejectedValue(new Error('dialog failed'))
    expect(await ask('choose-app-background')).toEqual({ ok: false, reason: 'unreadable' })
  })

  it('can be cleared', async () => {
    await ask('clear-app-background')
    expect(store.clear).toHaveBeenCalledOnce()
  })
})
