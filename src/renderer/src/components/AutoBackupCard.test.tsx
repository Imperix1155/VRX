// @vitest-environment jsdom
/**
 * Settings → Accounts → Back up automatically. The switch starts off, a
 * restore asks before it calls main, and the call carries the copy's name.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AutoBackupCopy,
  AutoBackupFolderResult,
  AutoBackupRestoreResult,
  AutoBackupStatus
} from '@shared/autoBackup'
import { DEFAULT_SETTINGS } from '@shared/settings'
import i18n from '../i18n'
import { translate as msg } from '../i18n/translate'
import { useHistoryMoves } from '../queries/activity'
import { useSettingsStore } from '../stores/settings'
import AutoBackupCard from './AutoBackupCard'

const realUpdate = useSettingsStore.getState().updateSettings

let getAutoBackup: ReturnType<typeof vi.fn<() => Promise<AutoBackupStatus>>>
let restoreAutoBackup: ReturnType<
  typeof vi.fn<(req: { id: string }) => Promise<AutoBackupRestoreResult>>
>
let chooseAutoBackupFolder: ReturnType<typeof vi.fn<() => Promise<AutoBackupFolderResult>>>

const idle = (): AutoBackupStatus => ({
  usingDefaultFolder: true,
  folderName: 'backups',
  lastBackupAt: null,
  lastError: null,
  copies: []
})

const copyOf = (given: Partial<AutoBackupCopy> = {}): AutoBackupCopy => ({
  id: 'vrx-backup-20261125T053301123Z',
  createdAt: Date.UTC(2026, 10, 25, 5, 33),
  bytes: 1536,
  hasHistory: true,
  beforeRestore: false,
  ...given
})

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (): void {
    this.removeAttribute('open')
  }
  getAutoBackup = vi.fn<() => Promise<AutoBackupStatus>>(async () => idle())
  restoreAutoBackup = vi.fn<(req: { id: string }) => Promise<AutoBackupRestoreResult>>(
    async () => ({
      ok: true
    })
  )
  chooseAutoBackupFolder = vi.fn<() => Promise<AutoBackupFolderResult>>(async () => ({
    ok: false,
    reason: 'cancelled'
  }))
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, updateSettings: realUpdate })
  ;(window as unknown as { vrx?: unknown }).vrx = {
    getAutoBackup,
    restoreAutoBackup,
    chooseAutoBackupFolder,
    resetAutoBackupFolder: async () => ({ usingDefaultFolder: true, folderName: 'backups' }),
    onAutoBackupChanged: () => () => undefined,
    onIdentityBoundary: () => () => undefined
  }
})

afterEach(() => {
  cleanup()
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, updateSettings: realUpdate })
  ;(window as unknown as { vrx?: unknown }).vrx = undefined
  void i18n.changeLanguage('en')
})

describe('Back up automatically', () => {
  it('starts off and hides how often until it is on', () => {
    render(<AutoBackupCard />)
    expect(
      screen.getByRole('radio', { name: msg('settings.boolean.off') }).getAttribute('aria-checked')
    ).toBe('true')
    expect(
      screen.queryByRole('radiogroup', { name: msg('settings.autoBackup.interval.aria') })
    ).toBeNull()
  })

  it('says the folder cannot be used when going back to the default fails', async () => {
    getAutoBackup.mockResolvedValue({ ...idle(), usingDefaultFolder: false, folderName: 'Copies' })
    Object.assign(window.vrx ?? {}, {
      resetAutoBackupFolder: () => Promise.reject(new Error('no answer'))
    })
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, autoBackup: true } })
    render(<AutoBackupCard />)
    fireEvent.click(
      await screen.findByRole('button', { name: msg('settings.autoBackup.folder.useDefault') })
    )
    expect(await screen.findByText(msg('settings.autoBackup.error.folder'))).toBeTruthy()
    expect(screen.queryByText(msg('settings.autoBackup.tooMany'))).toBeNull()
  })

  it('turns automatic backup on', () => {
    const updateSettings = vi.fn()
    useSettingsStore.setState({ updateSettings })
    render(<AutoBackupCard />)
    fireEvent.click(screen.getByRole('radio', { name: msg('settings.boolean.on') }))
    expect(updateSettings).toHaveBeenCalledWith({ autoBackup: true })
  })

  it('shows when the last backup was made', async () => {
    const lastBackupAt = Date.UTC(2026, 10, 25, 5, 33)
    getAutoBackup.mockResolvedValue({ ...idle(), lastBackupAt })
    render(<AutoBackupCard />)
    const time = new Intl.DateTimeFormat(i18n.language, {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(lastBackupAt)
    await waitFor(() =>
      expect(screen.getByText(msg('settings.autoBackup.last', { time })).textContent).toBe(
        msg('settings.autoBackup.last', { time })
      )
    )
  })

  it('says when the backup folder cannot be used', async () => {
    getAutoBackup.mockResolvedValue({ ...idle(), lastError: 'folder' })
    render(<AutoBackupCard />)
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe(msg('settings.autoBackup.error.folder'))
    )
  })

  it('asks before restoring and sends the copy name', async () => {
    const id = 'vrx-backup-20261125T053301123Z'
    getAutoBackup.mockResolvedValue({
      ...idle(),
      copies: [copyOf({ id })]
    })
    render(<AutoBackupCard />)
    await waitFor(() => expect(getAutoBackup).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: msg('settings.autoBackup.restoreButton') }))
    fireEvent.click(screen.getByRole('button', { name: msg('settings.autoBackup.list.restore') }))
    expect(screen.getByText(msg('settings.autoBackup.list.ask')).textContent).toBe(
      msg('settings.autoBackup.list.ask')
    )
    fireEvent.click(screen.getByRole('button', { name: msg('settings.autoBackup.list.cancel') }))
    expect(restoreAutoBackup).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: msg('settings.autoBackup.list.restore') }))
    fireEvent.click(screen.getByRole('button', { name: msg('settings.autoBackup.list.confirm') }))
    await waitFor(() => expect(restoreAutoBackup).toHaveBeenCalledTimes(1))
    expect(restoreAutoBackup).toHaveBeenCalledWith({ id })
    expect(restoreAutoBackup.mock.calls[0]?.[0]).toEqual({ id })
  })

  it('tells every view that saved history was replaced, also after the page was left', async () => {
    const moves = renderHook(() => useHistoryMoves()).result
    const before = moves.current
    let answer: (result: AutoBackupRestoreResult) => void = () => undefined
    restoreAutoBackup.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve
        })
    )
    getAutoBackup.mockResolvedValue({
      ...idle(),
      copies: [copyOf()]
    })
    for (const [result, told] of [
      [{ ok: false, reason: 'failed' }, before],
      [{ ok: true }, before + 1]
    ] as const) {
      const card = render(<AutoBackupCard />)
      const press = async (key: string): Promise<void> => {
        fireEvent.click(await screen.findByRole('button', { name: msg(key) }))
      }
      await press('settings.autoBackup.restoreButton')
      await press('settings.autoBackup.list.restore')
      await press('settings.autoBackup.list.confirm')
      card.unmount()
      await act(async () => answer(result))
      expect(moves.current).toBe(told)
    }
  })

  it('keeps the newest answer when an earlier read of the folder comes back last', async () => {
    let changed = (): void => undefined
    ;(window as unknown as { vrx: Record<string, unknown> }).vrx.onAutoBackupChanged = (
      callback: () => void
    ) => {
      changed = callback
      return () => undefined
    }
    let answerFirst: (status: AutoBackupStatus) => void = () => undefined
    const inFolder = (folderName: string): AutoBackupStatus => ({
      ...idle(),
      usingDefaultFolder: false,
      folderName
    })
    getAutoBackup
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockImplementation(async () => inFolder('NewFolder'))
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, autoBackup: true } })
    render(<AutoBackupCard />)
    await act(async () => changed())
    expect(screen.getByText(/NewFolder/)).toBeTruthy()
    await act(async () => answerFirst(inFolder('OldFolder')))
    expect(screen.queryByText(/OldFolder/)).toBeNull()
    expect(screen.getByText(/NewFolder/)).toBeTruthy()
  })

  it('names the copy from before the last restore, and says the next one replaces it', async () => {
    const id = 'vrx-safety-20261126T053301123Z'
    getAutoBackup.mockResolvedValue({
      ...idle(),
      copies: [copyOf({ id, beforeRestore: true }), copyOf()]
    })
    render(<AutoBackupCard />)
    fireEvent.click(screen.getByRole('button', { name: msg('settings.autoBackup.restoreButton') }))
    const label = await screen.findByText(msg('settings.autoBackup.list.beforeRestore'))
    const row = within(screen.getAllByRole('listitem')[0]!)
    expect(row.getByText(label.textContent)).toBe(label)
    fireEvent.click(row.getByRole('button', { name: msg('settings.autoBackup.list.restore') }))
    expect(row.getByText(msg('settings.autoBackup.list.askAgain'))).toBeTruthy()
    fireEvent.click(row.getByRole('button', { name: msg('settings.autoBackup.list.confirm') }))
    await waitFor(() => expect(restoreAutoBackup).toHaveBeenCalledWith({ id }))
  })

  it('keeps keyboard focus in the dialog while a restore is asked and answered', async () => {
    const other = copyOf({ id: 'vrx-backup-20261126T053301123Z' })
    getAutoBackup.mockResolvedValue({ ...idle(), copies: [other, copyOf()] })
    render(<AutoBackupCard />)
    fireEvent.click(screen.getByRole('button', { name: msg('settings.autoBackup.restoreButton') }))
    await screen.findAllByRole('listitem')
    const inRow = (index: number, key: string): HTMLElement =>
      within(screen.getAllByRole('listitem')[index]!).getByRole('button', { name: msg(key) })
    const press = (index: number, key: string): void => {
      inRow(index, key).focus()
      fireEvent.click(inRow(index, key))
    }

    press(0, 'settings.autoBackup.list.restore')
    expect(document.activeElement).toBe(inRow(0, 'settings.autoBackup.list.cancel'))
    press(0, 'settings.autoBackup.list.cancel')
    expect(document.activeElement).toBe(inRow(0, 'settings.autoBackup.list.restore'))

    // Asking about another copy closes the first question, whichever is higher.
    for (const [first, second] of [
      [0, 1],
      [1, 0]
    ] as const) {
      press(first, 'settings.autoBackup.list.restore')
      press(second, 'settings.autoBackup.list.restore')
      expect(document.activeElement).toBe(inRow(second, 'settings.autoBackup.list.cancel'))
      press(second, 'settings.autoBackup.list.cancel')
    }

    // The copy that was restored may be gone afterwards: focus goes to Close.
    getAutoBackup.mockResolvedValue({ ...idle(), copies: [other] })
    press(1, 'settings.autoBackup.list.restore')
    press(1, 'settings.autoBackup.list.confirm')
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1))
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: msg('drawer.close') }))
    )
  })

  it('lists a copy without history but offers no restore for it', async () => {
    getAutoBackup.mockResolvedValue({
      ...idle(),
      copies: [copyOf({ hasHistory: false })]
    })
    render(<AutoBackupCard />)
    fireEvent.click(screen.getByRole('button', { name: msg('settings.autoBackup.restoreButton') }))
    await screen.findByText(msg('settings.autoBackup.list.noHistory'))
    expect(
      screen.queryByRole('button', { name: msg('settings.autoBackup.list.restore') })
    ).toBeNull()
  })
})
