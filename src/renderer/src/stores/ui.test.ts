import { beforeEach, describe, expect, it } from 'vitest'
import { useUiStore } from './ui'
import type { ActiveTab } from './ui'

describe('useUiStore', () => {
  beforeEach(() => {
    useUiStore.setState({ activeTab: 'dashboard' })
  })

  it('seeds with dashboard as the default active tab', () => {
    expect(useUiStore.getState().activeTab).toBe('dashboard')
  })

  it('setActiveTab switches between all §8 nav views', () => {
    const tabs: ActiveTab[] = ['dashboard', 'friends', 'explore', 'settings']
    for (const tab of tabs) {
      useUiStore.getState().setActiveTab(tab)
      expect(useUiStore.getState().activeTab).toBe(tab)
    }
  })
})
