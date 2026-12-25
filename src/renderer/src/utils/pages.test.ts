import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { SIDEBAR_PAGES } from '@shared/types'
import { isPageShown, OPTIONAL_PAGES } from './pages'

const PAGES = [...SIDEBAR_PAGES, 'settings'] as const
const hidden = {
  ...DEFAULT_SETTINGS,
  ...Object.fromEntries(OPTIONAL_PAGES.map(({ setting }) => [setting, false]))
}
const shownWith = (settings: typeof DEFAULT_SETTINGS): string[] =>
  PAGES.filter((page) => isPageShown(page, settings))

describe('isPageShown', () => {
  it('hides only the optional pages', () => {
    expect(shownWith(hidden)).toEqual(['dashboard', 'friends', 'avatars', 'settings'])
  })

  it('shows every page when every switch is on', () => {
    expect(shownWith(DEFAULT_SETTINGS)).toEqual([...PAGES])
  })

  it('reads each switch on its own', () => {
    for (const { id, setting } of OPTIONAL_PAGES) {
      expect(shownWith({ ...hidden, [setting]: true })).toEqual(
        PAGES.filter((page) => page === id || isPageShown(page, hidden))
      )
    }
  })
})
