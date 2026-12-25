// @vitest-environment jsdom
/** Main ends Do not disturb by itself when a game starts and tells the window. */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import { useSettingsStore } from '../stores/settings'
import { useDoNotDisturbSync } from './useDoNotDisturbSync'
import { stubBridge } from '../test-utils/stubBridge'

type Ended = Pick<Settings, 'doNotDisturb' | 'doNotDisturbUntil'>

const ended: Ended = { doNotDisturb: 'off', doNotDisturbUntil: null }
let push: (event: Ended) => void

beforeEach(() => {
  window.vrx = stubBridge({
    onDoNotDisturbChanged: (callback: (event: Ended) => void) => {
      push = callback
      return () => undefined
    }
  })
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, doNotDisturb: 'until-off' } })
})

afterEach(() => {
  cleanup()
  useSettingsStore.setState(useSettingsStore.getInitialState(), true)
})

describe('useDoNotDisturbSync', () => {
  it('shows what main applied without asking main to save it again', () => {
    renderHook(() => useDoNotDisturbSync())
    act(() => push(ended))
    const { settings, unsaved } = useSettingsStore.getState()
    expect(settings.doNotDisturb).toBe('off')
    expect(unsaved).toBeNull()
  })

  it('adds it to an edit still on its way, which would turn it back otherwise', () => {
    renderHook(() => useDoNotDisturbSync())
    act(() => useSettingsStore.getState().updateSettings({ doNotDisturb: '1h', theme: 'light' }))
    act(() => push(ended))
    const { settings, unsaved } = useSettingsStore.getState()
    expect(settings).toMatchObject({ theme: 'light', ...ended })
    expect(unsaved).toEqual({ theme: 'light', ...ended })
  })
})
