// @vitest-environment jsdom
/** The window loads its settings from main and sends back what was edited. */
import { Component } from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LoadedSettings } from '@shared/ipc'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import { useSettingsStore } from '../stores/settings'
import { useSettingsPersistence } from './useSettingsPersistence'
import { stubBridge } from '../test-utils/stubBridge'
import { loadedSettings } from '../test-utils/loadedSettings'

function Probe(): null {
  useSettingsPersistence()
  return null
}

class TestErrorBoundary extends Component<{ children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  render(): React.ReactNode {
    return this.state.error ? <p role="alert">{this.state.error.message}</p> : this.props.children
  }
}

const SAVED: Settings = { ...DEFAULT_SETTINGS, theme: 'dark', labelScheme: 'chilloutvr' }

type Save = (request: { patch: Partial<Settings> }) => Promise<Settings>

/** Main, as the window sees it: it keeps the settings and answers with them. */
function installMain(
  over: { getSettings?: () => Promise<LoadedSettings>; saveSettings?: Save } = {}
): { getSettings: ReturnType<typeof vi.fn>; saveSettings: ReturnType<typeof vi.fn<Save>> } {
  let held = SAVED
  const main = {
    getSettings: vi.fn(over.getSettings ?? (() => Promise.resolve(loadedSettings(held)))),
    saveSettings: vi.fn<Save>(
      over.saveSettings ?? (({ patch }) => Promise.resolve((held = { ...held, ...patch })))
    )
  }
  window.vrx = stubBridge(main)
  return main
}

const store = useSettingsStore.getState
const edit = (patch: Partial<Settings>): void => act(() => store().updateSettings(patch))
const patches = (save: { mock: { calls: Parameters<Save>[] } }): Partial<Settings>[] =>
  save.mock.calls.map(([request]) => request.patch)

async function renderLoaded(): Promise<void> {
  render(<Probe />)
  await waitFor(() => expect(store().hydrated).toBe(true))
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useSettingsStore.setState(useSettingsStore.getInitialState(), true)
})

describe('loading', () => {
  it("shows main's settings, with nothing to save", async () => {
    const { saveSettings } = installMain()
    await renderLoaded()
    expect(store()).toMatchObject({
      settings: SAVED,
      unsaved: null,
      loadFallback: false,
      resetNotice: false
    })
    expect(saveSettings).not.toHaveBeenCalled()
  })

  it('takes over what main says about the file', async () => {
    installMain({
      getSettings: () => Promise.resolve(loadedSettings({}, { fallback: true, reset: true }))
    })
    await renderLoaded()
    expect(store()).toMatchObject({ loadFallback: true, resetNotice: true })
  })

  it('keeps an edit made before the settings arrived', async () => {
    const answer = Promise.withResolvers<LoadedSettings>()
    const { saveSettings } = installMain({ getSettings: () => answer.promise })
    render(<Probe />)
    edit({ drawerOpener: 'avatar' })
    expect(store().hydrated).toBe(false)

    await act(async () => answer.resolve(loadedSettings(SAVED)))
    await waitFor(() => expect(store().unsaved).toBeNull())
    expect(store().settings).toEqual({ ...SAVED, drawerOpener: 'avatar' })
    // Only the edit goes to main: the defaults it was made on never do.
    expect(patches(saveSettings)).toEqual([{ drawerOpener: 'avatar' }])
  })

  it('asks main again after a burst of requests was turned away', async () => {
    vi.useFakeTimers()
    const { getSettings } = installMain()
    getSettings.mockRejectedValueOnce(new Error('rate_limited'))
    render(<Probe />)
    await act(() => vi.advanceTimersByTimeAsync(249))
    expect(getSettings).toHaveBeenCalledOnce()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(getSettings).toHaveBeenCalledTimes(2)
    expect(store()).toMatchObject({ settings: SAVED, hydrated: true })
  })

  it.each([
    ['at once when main cannot answer', 'bridge broke', 1],
    ['after three refusals', 'rate_limited', 3]
  ])('hands a failed load to the error boundary %s', async (_label, message, tries) => {
    vi.useFakeTimers()
    const { getSettings, saveSettings } = installMain({
      getSettings: () => Promise.reject(new Error(message))
    })
    render(
      <TestErrorBoundary>
        <Probe />
      </TestErrorBoundary>,
      { onCaughtError: () => undefined }
    )
    await act(() => vi.advanceTimersByTimeAsync(750))
    expect(getSettings).toHaveBeenCalledTimes(tries)
    expect(screen.getByRole('alert').textContent).toBe('Settings failed to load')
    expect(store().hydrated).toBe(false)
    expect(saveSettings).not.toHaveBeenCalled()
  })
})

describe('saving', () => {
  it("sends only what was edited and takes over main's answer", async () => {
    // The file could not be read at launch; main reads it again before it saves.
    const inFile: Settings = { ...DEFAULT_SETTINGS, theme: 'light' }
    const { saveSettings } = installMain({
      getSettings: () => Promise.resolve(loadedSettings({}, { fallback: true })),
      saveSettings: ({ patch }) => Promise.resolve({ ...inFile, ...patch })
    })
    await renderLoaded()
    edit({ drawerOpener: 'avatar' })
    await waitFor(() => expect(store().unsaved).toBeNull())
    expect(patches(saveSettings)).toEqual([{ drawerOpener: 'avatar' }])
    expect(store()).toMatchObject({
      settings: { ...inFile, drawerOpener: 'avatar' },
      loadFallback: false,
      saving: false
    })
  })

  it('counts only the answer to the latest edit', async () => {
    const answers = [Promise.withResolvers<Settings>(), Promise.withResolvers<Settings>()]
    const { saveSettings } = installMain()
    for (const answer of answers) saveSettings.mockReturnValueOnce(answer.promise)
    await renderLoaded()
    edit({ theme: 'light' })
    edit({ theme: SAVED.theme, drawerOpener: 'avatar' })
    // The second save carries both edits, also the one that was changed back.
    expect(patches(saveSettings)).toEqual([
      { theme: 'light' },
      { theme: SAVED.theme, drawerOpener: 'avatar' }
    ])

    await act(async () => answers[0]!.resolve({ ...SAVED, theme: 'light' }))
    expect(store()).toMatchObject({ settings: { theme: SAVED.theme }, saving: true })
    expect(store().unsaved).not.toBeNull()

    await act(async () => answers[1]!.resolve({ ...SAVED, drawerOpener: 'avatar' }))
    expect(store()).toMatchObject({
      settings: { ...SAVED, drawerOpener: 'avatar' },
      unsaved: null,
      saving: false
    })
  })

  it('ignores an earlier failure once a later save worked', async () => {
    const first = Promise.withResolvers<Settings>()
    const { saveSettings } = installMain()
    saveSettings.mockReturnValueOnce(first.promise)
    await renderLoaded()
    edit({ theme: 'light' })
    edit({ drawerOpener: 'avatar' })
    await waitFor(() => expect(store().unsaved).toBeNull())
    await act(async () => first.reject(new Error('old failure')))
    expect(store()).toMatchObject({
      settings: { theme: 'light', drawerOpener: 'avatar' },
      saveError: false
    })
  })

  it('keeps the edits of a failed save and sends them again on Retry', async () => {
    const { saveSettings } = installMain()
    saveSettings.mockRejectedValueOnce(new Error('disk full'))
    await renderLoaded()
    edit({ theme: 'light' })
    await waitFor(() => expect(store().saveError).toBe(true))
    expect(store()).toMatchObject({
      settings: { theme: 'light' },
      unsaved: { theme: 'light' },
      saving: false
    })

    act(() => store().retrySave())
    await waitFor(() => expect(store().unsaved).toBeNull())
    expect(store().saveError).toBe(false)
    expect(patches(saveSettings)).toEqual([{ theme: 'light' }, { theme: 'light' }])
  })

  it('asks main to write what it could not write before the window was reloaded', async () => {
    const { saveSettings } = installMain({
      getSettings: () => Promise.resolve(loadedSettings(SAVED, { unsaved: true }))
    })
    saveSettings.mockRejectedValueOnce(new Error('disk full'))
    await renderLoaded()
    await waitFor(() => expect(store().saveError).toBe(true))
    expect(store().unsaved).toEqual({})

    act(() => store().retrySave())
    await waitFor(() => expect(store().unsaved).toBeNull())
    expect(patches(saveSettings)).toEqual([{}, {}])
    expect(store()).toMatchObject({ settings: SAVED, saveError: false })
  })

  it('sends an edit before the window can close', async () => {
    const { saveSettings } = installMain()
    render(<Probe />)
    await waitFor(() => expect(store().hydrated).toBe(true))
    edit({ theme: 'light' })
    cleanup()
    expect(patches(saveSettings)).toEqual([{ theme: 'light' }])
  })
})
