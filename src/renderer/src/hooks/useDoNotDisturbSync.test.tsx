// @vitest-environment jsdom
/** Main ends Do not disturb by itself when a game starts and tells the window. */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import { useSettingsStore } from '../stores/settings'
import { useDoNotDisturbSync } from './useDoNotDisturbSync'

type Ended = Pick<Settings, 'doNotDisturb' | 'doNotDisturbUntil'>

const muted: Settings = { ...DEFAULT_SETTINGS, doNotDisturb: 'until-off' }
const ended: Ended = { doNotDisturb: 'off', doNotDisturbUntil: null }
let push: (event: Ended) => void

beforeEach(() => {
  Object.defineProperty(window, 'vrx', {
    configurable: true,
    value: {
      onDoNotDisturbChanged: (callback: (event: Ended) => void) => {
        push = callback
        return () => undefined
      }
    }
  })
  useSettingsStore.getState().setSettings(muted)
})

afterEach(() => {
  cleanup()
  useSettingsStore.getState().setSettings(DEFAULT_SETTINGS)
})

describe('useDoNotDisturbSync', () => {
  it('shows what main applied without asking main to save it again', () => {
    renderHook(() => useDoNotDisturbSync())
    act(() => push(ended))
    const state = useSettingsStore.getState()
    expect(state.settings.doNotDisturb).toBe('off')
    expect(state.dirty).toBe(false)
    expect(state.acknowledgedSettings).toBe(state.settings)
  })

  it('keeps an edit that is still being saved', () => {
    renderHook(() => useDoNotDisturbSync())
    act(() => useSettingsStore.getState().updateSettings({ density: 'compact' }))
    act(() => push(ended))
    const state = useSettingsStore.getState()
    expect(state.settings).toMatchObject({ density: 'compact', doNotDisturb: 'off' })
    expect(state.dirty).toBe(true)
    expect(state.acknowledgedSettings).toBe(muted)
  })
})
