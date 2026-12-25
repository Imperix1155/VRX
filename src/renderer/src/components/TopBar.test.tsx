// @vitest-environment jsdom
/** The top bar: the page's title, the control that belongs to it, and the counts. */
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import '../i18n'
import { translate as msg } from '../i18n/translate'
import { useFriendsStore } from '../stores/friends'
import { useUiStore } from '../stores/ui'
import { render } from '../test-utils/render'
import TopBar from './TopBar'

const filter = (): HTMLElement | null =>
  screen.queryByRole('radiogroup', { name: msg('shell.seg.aria') })
const categories = (): HTMLElement | null =>
  screen.queryByRole('radiogroup', { name: msg('settings.categories.aria') })
const words = (group: HTMLElement): Array<string | null> =>
  within(group)
    .getAllByRole('radio')
    .map(({ textContent }) => textContent)

beforeEach(() => {
  useFriendsStore.setState({ platformFilter: 'all' })
  useUiStore.setState({ activeTab: 'dashboard', settingsCategory: 'appearance' })
})
afterEach(cleanup)

it.each(['dashboard', 'friends', 'explore'] as const)(
  'has the platform filter right beside the counts on %s',
  (activeTab) => {
    useUiStore.setState({ activeTab })
    render(<TopBar />)
    expect(screen.getByRole('heading').textContent).toBe(msg(`shell.nav.${activeTab}`))
    expect(words(filter()!)).toEqual(['VRC', 'ALL', 'CVR'])
    expect(categories()).toBeNull()
    expect(filter()!.className.split(' ')).toContain('glass-panel')
    expect(screen.getByTestId('topbar-contextual-dock').nextElementSibling).toBe(
      screen.getByTestId('topbar-counts')
    )
  }
)

it('has the settings categories in its place on Settings', () => {
  useUiStore.setState({ activeTab: 'settings' })
  render(<TopBar />)
  expect(filter()).toBeNull()
  expect(categories()!.className.split(' ')).toContain('glass-panel')
  expect(words(categories()!)).toEqual([
    'Appearance',
    'Dashboard',
    'Behavior',
    'Notifications',
    'Accounts',
    'About'
  ])
  fireEvent.click(screen.getByRole('radio', { name: 'Behavior' }))
  expect(useUiStore.getState().settingsCategory).toBe('behavior')
})

it('keeps the chosen platform over a visit to Settings', () => {
  render(<TopBar />)
  fireEvent.click(screen.getByRole('radio', { name: 'CVR' }))
  act(() => useUiStore.setState({ activeTab: 'settings' }))
  expect(filter()).toBeNull()
  act(() => useUiStore.setState({ activeTab: 'dashboard' }))
  expect(screen.getByRole('radio', { name: 'CVR' }).getAttribute('aria-checked')).toBe('true')
  expect(useFriendsStore.getState().platformFilter).toBe('chilloutvr')
})
