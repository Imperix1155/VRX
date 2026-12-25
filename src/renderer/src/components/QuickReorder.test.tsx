// @vitest-environment jsdom
/**
 * Quick reorder (owner, 2026-11-15): the saved sidebar order with Settings
 * always last, the right-click menu and its switch, reorder mode in the
 * sidebar and on the Dashboard's reorder list, Reset order, and the Settings
 * panel that holds the switch.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import type { DashboardSpan } from '@shared/dashboardLayout'
import { DASHBOARD_SECTIONS, SIDEBAR_PAGES } from '@shared/types'
import { render } from '../test-utils/render'
import '../i18n'
import { translate as t } from '../i18n/translate'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import DashboardReorderList from './DashboardReorderList'
import QuickReorderMenu from './QuickReorderMenu'
import Sidebar from './Sidebar'

vi.mock('../hooks/useUpdater', () => ({
  useUpdater: () => ({
    state: {
      state: 'idle',
      currentVersion: '0.14.0',
      availableVersion: null,
      progressPercent: 0,
      failure: null
    },
    check: vi.fn(),
    download: vi.fn(),
    install: vi.fn()
  })
}))

const layout = vi.hoisted(() => ({ narrow: false }))
vi.mock('../hooks/usePictureColumns', async (original) => ({
  ...(await original<typeof import('../hooks/usePictureColumns')>()),
  useDashboardNarrow: () => layout.narrow
}))

const settings = (): Settings => useSettingsStore.getState().settings

function withSettings(patch: Partial<Settings>): void {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ...patch } })
}

function nav(): HTMLElement {
  return screen.getByRole('navigation', { name: t('shell.nav.aria') })
}

function navLabels(): string[] {
  return within(nav())
    .getAllByRole('button')
    .map((button) => button.textContent ?? '')
}

const labels = (tabs: readonly string[]): string[] => tabs.map((tab) => t(`shell.nav.${tab}`))

function page(tab: string): HTMLElement {
  return within(nav()).getByRole('button', { name: t(`shell.nav.${tab}`) })
}

/** Right-click the nav and press the menu's one item. */
function pickFromMenu(): void {
  fireEvent.contextMenu(page('friends'), { clientX: 60, clientY: 120 })
  fireEvent.click(screen.getByRole('menuitem'))
}

afterEach(() => {
  cleanup()
  layout.narrow = false
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  useUiStore.setState({ activeTab: 'dashboard', reorderMode: false })
})

describe('Sidebar order', () => {
  it('follows the saved order and always ends with Settings', () => {
    withSettings({
      sidebarOrder: [
        'avatars',
        'friends',
        'dashboard',
        'hot',
        'activity',
        'inbox',
        'explore',
        'search',
        'groups'
      ]
    })
    render(<Sidebar />)
    expect(navLabels()).toEqual(
      labels([
        'avatars',
        'friends',
        'dashboard',
        'hot',
        'activity',
        'inbox',
        'explore',
        'search',
        'groups',
        'settings'
      ])
    )
  })

  it('offers nothing to drag outside reorder mode', () => {
    render(<Sidebar />)
    expect(nav().querySelector('[data-reorder-item]')).toBeNull()
    expect(nav().querySelector('[data-reorder-grip]')).toBeNull()
    fireEvent.keyDown(page('friends'), { key: 'ArrowDown' })
    expect(settings().sidebarOrder).toEqual([...SIDEBAR_PAGES])
  })
})

describe('Right-click menu', () => {
  it('opens on a right-click, starts reorder mode, and says Done while it is on', () => {
    render(<Sidebar />)
    fireEvent.contextMenu(page('friends'), { clientX: 60, clientY: 120 })
    const item = screen.getByRole('menuitem', { name: t('reorder.start') })
    expect(document.activeElement).toBe(item)
    fireEvent.click(item)
    expect(useUiStore.getState().reorderMode).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.contextMenu(page('friends'), { clientX: 60, clientY: 120 })
    fireEvent.click(screen.getByRole('menuitem', { name: t('reorder.done') }))
    expect(useUiStore.getState().reorderMode).toBe(false)
  })

  it('folds on Esc without starting anything, and on a press outside', () => {
    render(<Sidebar />)
    fireEvent.contextMenu(page('friends'), { clientX: 60, clientY: 120 })
    fireEvent.keyDown(screen.getByRole('menuitem'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(useUiStore.getState().reorderMode).toBe(false)

    fireEvent.contextMenu(page('friends'), { clientX: 60, clientY: 120 })
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('does nothing while Quick reorder is off', () => {
    withSettings({ quickReorder: false })
    render(<Sidebar />)
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    page('friends').dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('Sidebar reorder mode', () => {
  it('lets every page but Settings move, and ends on Done or Esc', () => {
    render(<Sidebar />)
    pickFromMenu()
    for (const tab of SIDEBAR_PAGES) {
      expect(page(tab).hasAttribute('data-reorder-item')).toBe(true)
      expect(page(tab).querySelector('[data-reorder-grip]')).not.toBeNull()
    }
    expect(page('settings').hasAttribute('data-reorder-item')).toBe(false)
    expect(page('settings').querySelector('[data-reorder-grip]')).toBeNull()
    expect(screen.getByText(t('reorder.sidebarHint'))).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: t('reorder.done') }))
    expect(useUiStore.getState().reorderMode).toBe(false)
    expect(nav().querySelector('[data-reorder-item]')).toBeNull()

    pickFromMenu()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(useUiStore.getState().reorderMode).toBe(false)
  })

  it('moves a page with the arrow keys, saves it, and says where it went', () => {
    render(<Sidebar />)
    pickFromMenu()
    page('friends').focus()
    fireEvent.keyDown(page('friends'), { key: 'ArrowDown' })
    expect(settings().sidebarOrder.slice(0, 3)).toEqual(['dashboard', 'hot', 'friends'])
    expect(navLabels().slice(0, 3)).toEqual(labels(['dashboard', 'hot', 'friends']))
    expect(document.activeElement).toBe(page('friends'))
    expect(
      screen.getByText(
        t('reorder.moved', {
          name: t('shell.nav.friends'),
          position: 3,
          count: SIDEBAR_PAGES.length
        })
      )
    ).toBeTruthy()
    // The last movable page cannot pass Settings.
    fireEvent.keyDown(page('avatars'), { key: 'ArrowDown' })
    expect(navLabels().at(-1)).toBe(t('shell.nav.settings'))
    expect(settings().sidebarOrder.at(-1)).toBe('avatars')
  })

  it('still opens a page on a plain click', () => {
    render(<Sidebar />)
    pickFromMenu()
    fireEvent.click(page('friends'))
    expect(useUiStore.getState().activeTab).toBe('friends')
  })

  it('keeps hidden pages in their own places in the saved order', () => {
    withSettings({ showHotInstancesPage: false, showInboxPage: false })
    render(<Sidebar />)
    pickFromMenu()
    // On screen: dashboard, friends, activity, explore, ... Move Activity up.
    fireEvent.keyDown(page('activity'), { key: 'ArrowUp' })
    expect(settings().sidebarOrder).toEqual([
      'dashboard',
      'activity',
      'hot',
      'friends',
      'inbox',
      'explore',
      'search',
      'groups',
      'avatars'
    ])
  })

  it('puts the sidebar and the Dashboard back with Reset order', () => {
    withSettings({
      sidebarOrder: ['friends', ...SIDEBAR_PAGES.filter((tab) => tab !== 'friends')],
      dashboardSections: ['hot', 'popular', 'invites', 'wearing-now'],
      dashboardSectionOrder: 'hot-first'
    })
    render(<Sidebar />)
    pickFromMenu()
    const reset = screen.getByRole('button', { name: t('reorder.reset') })
    expect(reset.getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(reset)
    expect(settings().sidebarOrder).toEqual([...SIDEBAR_PAGES])
    expect(settings().dashboardSections).toEqual([...DASHBOARD_SECTIONS])
    expect(settings().dashboardSectionOrder).toBe('hot-first')
    expect(screen.getByText(t('reorder.resetDone'))).toBeTruthy()
    // Nothing left to reset: the button stays focusable but does nothing.
    expect(reset.getAttribute('aria-disabled')).toBe('true')
    expect(reset.hasAttribute('disabled')).toBe(false)
    // Reset keeps reorder mode on.
    expect(useUiStore.getState().reorderMode).toBe(true)
  })
})

describe('Dashboard reorder list', () => {
  const cards = (): HTMLElement[] => [
    ...screen.getByRole('list').querySelectorAll<HTMLElement>('[data-reorder-section]')
  ]

  const cardOf = (button: HTMLElement): HTMLElement => {
    const card = button.closest('li')
    expect(card).toBeInstanceOf(HTMLElement)
    return card as HTMLElement
  }

  it('lists every section in order, marking one that is switched off', () => {
    withSettings({ dashboardInvites: false })
    render(<DashboardReorderList />)
    const width = (span: 2 | 3 | 4 | 6): string => t(`reorder.width.${span}`)
    expect(
      cards().map((card) => card.querySelector('[data-reorder-item]')?.getAttribute('aria-label'))
    ).toEqual([
      t('reorder.stats'),
      t('settings.dashboard.quickLaunch.label'),
      t('settings.dashboard.wearingNow.label'),
      t('settings.dashboard.invites.label'),
      t('settings.dashboard.hot.label'),
      t('settings.dashboard.popular.label')
    ])
    for (const card of cards()) {
      expect(card.querySelector('[data-reorder-width]')?.textContent).toBe(width(6))
    }
    expect(
      screen.getByRole('button', { name: t('settings.dashboard.invites.label') }).closest('li')
        ?.textContent
    ).toContain(t('reorder.sectionOff'))
    expect(screen.getByRole('list').querySelector('[data-reorder-look="full"]')).not.toBeNull()
    expect(screen.getByRole('list').querySelector('[data-reorder-look="compact"]')).not.toBeNull()
  })

  it('toggles Compact on a block and previews that look', () => {
    render(<DashboardReorderList />)
    const hot = screen.getByRole('button', {
      name: `${t('settings.dashboard.sections.compact')} · ${t('settings.boolean.off')}`
    })
    expect(hot.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(hot)
    expect(settings().dashboardCompact).toEqual({ hot: true, popular: true })
    expect(
      screen
        .getByRole('list')
        .querySelector('[data-reorder-section="hot"] [data-reorder-look="compact"]')
    ).not.toBeNull()
    expect(settings().dashboardSections).toEqual([...DASHBOARD_SECTIONS])
  })

  it('moves a section with the arrow keys and keeps the older order setting in step', () => {
    render(<DashboardReorderList />)
    const hot = screen.getByRole('button', {
      name: t('settings.dashboard.hot.label')
    })
    fireEvent.keyDown(hot, { key: 'ArrowUp' })
    expect(settings().dashboardSections).toEqual([
      'quick-launch',
      'wearing-now',
      'hot',
      'invites',
      'popular'
    ])
    expect(settings().dashboardSectionOrder).toBe('hot-first')
    expect(
      screen.getByText(
        t('reorder.moved', { name: t('settings.dashboard.hot.label'), position: 4, count: 6 })
      )
    ).toBeTruthy()
  })

  it('offers no resize edges in one column, where every block is full width', () => {
    layout.narrow = true
    render(<DashboardReorderList />)
    expect(document.querySelector('[data-reorder-item]')).toBeTruthy()
    expect(document.querySelector('[data-resize-handle]')).toBeNull()
  })

  it('widens from the right edge without moving the section', () => {
    render(<DashboardReorderList />)
    const button = screen.getByRole('button', { name: t('settings.dashboard.wearingNow.label') })
    const handle = cardOf(button).querySelector('[data-resize-handle="end"]')
    expect(handle).toBeInstanceOf(HTMLElement)
    const list = screen.getByRole('list')
    const box = {
      width: 900,
      height: 48,
      top: 0,
      left: 0,
      right: 900,
      bottom: 48,
      x: 0,
      y: 0,
      toJSON: () => ({})
    } as DOMRect
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(box)
    const item = button.closest('li')
    expect(item).toBeInstanceOf(HTMLElement)
    vi.spyOn(item as HTMLElement, 'getBoundingClientRect').mockReturnValue(box)
    fireEvent.pointerDown(handle as HTMLElement, {
      button: 0,
      pointerId: 1,
      clientX: 880,
      clientY: 20
    })
    // Far enough left for two columns, and far enough down that a leaked
    // move would treat this as a reorder.
    fireEvent.pointerMove(handle as HTMLElement, { pointerId: 1, clientX: 300, clientY: 240 })
    fireEvent.pointerUp(handle as HTMLElement, { pointerId: 1, clientX: 300, clientY: 240 })
    expect(settings().dashboardLayout.map((cell) => cell.section)).toEqual([
      'stats',
      ...DASHBOARD_SECTIONS
    ])
    expect(settings().dashboardLayout.find((cell) => cell.section === 'wearing-now')?.span).toBe(2)
  })

  it('keeps the second block in a row when its edge is pressed and released', () => {
    withSettings({
      dashboardLayout: settings().dashboardLayout.map((cell) =>
        cell.section === 'quick-launch' || cell.section === 'wearing-now'
          ? { ...cell, span: 3 }
          : cell
      )
    })
    render(<DashboardReorderList />)
    const wearing = screen.getByRole('button', { name: t('settings.dashboard.wearingNow.label') })
    const handle = cardOf(wearing).querySelector('[data-resize-handle="end"]')
    expect(handle).toBeInstanceOf(HTMLElement)
    const list = screen.getByRole('list')
    const grid = {
      width: 900,
      height: 200,
      top: 0,
      left: 0,
      right: 900,
      bottom: 200,
      x: 0,
      y: 0,
      toJSON: () => ({})
    } as DOMRect
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(grid)
    const item = wearing.closest('li')
    expect(item).toBeInstanceOf(HTMLElement)
    // Wearing now is the right half. Its right edge is the grid's right edge.
    vi.spyOn(item as HTMLElement, 'getBoundingClientRect').mockReturnValue({
      ...grid,
      left: 450,
      x: 450,
      width: 450
    })
    fireEvent.pointerDown(handle as HTMLElement, {
      button: 0,
      pointerId: 1,
      clientX: 890,
      clientY: 24
    })
    fireEvent.pointerUp(handle as HTMLElement, { pointerId: 1, clientX: 890, clientY: 24 })
    expect(settings().dashboardLayout.find((cell) => cell.section === 'wearing-now')?.span).toBe(3)
  })

  it('discards a drag when the pointer is cancelled', () => {
    render(<DashboardReorderList />)
    const before = settings().dashboardLayout.map((cell) => cell.section)
    const hot = screen.getByRole('button', {
      name: t('settings.dashboard.hot.label')
    })
    fireEvent.pointerDown(hot, { button: 0, pointerId: 1, clientX: 40, clientY: 20 })
    fireEvent.pointerMove(hot, { pointerId: 1, clientX: 40, clientY: 80 })
    fireEvent.pointerCancel(hot, { pointerId: 1, clientX: 40, clientY: 80 })
    expect(settings().dashboardLayout.map((cell) => cell.section)).toEqual(before)
  })

  it('grows the right-hand block when its edge is dragged past the row', () => {
    withSettings({
      dashboardLayout: settings().dashboardLayout.map((cell) =>
        cell.section === 'hot'
          ? { ...cell, span: 4 }
          : cell.section === 'popular'
            ? { ...cell, span: 2 }
            : cell
      )
    })
    render(<DashboardReorderList />)
    const popular = screen.getByRole('button', {
      name: t('settings.dashboard.popular.label')
    })
    const handle = cardOf(popular).querySelector('[data-resize-handle="end"]')
    expect(handle).toBeInstanceOf(HTMLElement)
    const list = screen.getByRole('list')
    const gridWidth = 900
    const column = (gridWidth - 14 * 5) / 6
    const blockLeft = 4 * (column + 14)
    const grid = {
      width: gridWidth,
      height: 200,
      top: 0,
      left: 0,
      right: gridWidth,
      bottom: 200,
      x: 0,
      y: 0,
      toJSON: () => ({})
    } as DOMRect
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(grid)
    const item = popular.closest('li')
    expect(item).toBeInstanceOf(HTMLElement)
    vi.spyOn(item as HTMLElement, 'getBoundingClientRect').mockReturnValue({
      ...grid,
      left: blockLeft,
      x: blockLeft,
      width: gridWidth - blockLeft
    })
    const grown = blockLeft + 4 * column + 3 * 14
    fireEvent.pointerDown(handle as HTMLElement, {
      button: 0,
      pointerId: 1,
      clientX: gridWidth - 4,
      clientY: 20
    })
    fireEvent.pointerMove(handle as HTMLElement, { pointerId: 1, clientX: grown, clientY: 20 })
    fireEvent.pointerUp(handle as HTMLElement, { pointerId: 1, clientX: grown, clientY: 20 })
    expect(settings().dashboardLayout.find((cell) => cell.section === 'popular')?.span).toBe(4)
  })

  it('grows the second block from one third to half when the pointer stays inside the row', () => {
    const layout = settings().dashboardLayout.map((cell) => ({ ...cell }))
    const order = ['stats', 'quick-launch', 'hot', 'wearing-now', 'invites', 'popular'] as const
    const spans: Record<(typeof order)[number], 2 | 3 | 6> = {
      stats: 6,
      'quick-launch': 3,
      hot: 2,
      'wearing-now': 6,
      invites: 6,
      popular: 6
    }
    withSettings({
      dashboardSections: ['quick-launch', 'hot', 'wearing-now', 'invites', 'popular'],
      dashboardLayout: order.map((section) => ({
        ...(layout.find((cell) => cell.section === section) ?? {
          section,
          span: 6,
          alone: 'fill' as const
        }),
        section,
        span: spans[section]
      }))
    })
    render(<DashboardReorderList />)
    const list = screen.getByRole('list')
    const painted = [...list.querySelectorAll('[data-reorder-section], [data-auto-fill]')].map(
      (element) =>
        element.getAttribute('data-reorder-section') ??
        `fill:${element.getAttribute('data-auto-fill')}`
    )
    const quickAt = painted.indexOf('quick-launch')
    expect(painted[quickAt + 1]).toBe('hot')
    expect(painted[quickAt + 2]).toBe('fill:hot')

    const gridWidth = 900
    const column = (gridWidth - 14 * 5) / 6
    const blockLeft = 3 * (column + 14)
    const grid = {
      width: gridWidth,
      height: 240,
      top: 0,
      left: 0,
      right: gridWidth,
      bottom: 240,
      x: 0,
      y: 0,
      toJSON: () => ({})
    } as DOMRect
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(grid)
    const hot = screen.getByRole('button', {
      name: t('settings.dashboard.hot.label')
    })
    const item = hot.closest('li')
    expect(item).toBeInstanceOf(HTMLElement)
    vi.spyOn(item as HTMLElement, 'getBoundingClientRect').mockReturnValue({
      ...grid,
      left: blockLeft,
      x: blockLeft,
      width: 2 * column + 14,
      right: blockLeft + 2 * column + 14
    })
    const handle = cardOf(hot).querySelector('[data-resize-handle="end"]')
    expect(handle).toBeInstanceOf(HTMLElement)
    const edge = blockLeft + 2 * column + 14 - 4
    fireEvent.pointerDown(handle as HTMLElement, {
      button: 0,
      pointerId: 1,
      clientX: edge,
      clientY: 40
    })
    fireEvent.pointerMove(handle as HTMLElement, {
      pointerId: 1,
      clientX: gridWidth - 4,
      clientY: 40
    })
    expect(cardOf(hot).querySelector('[data-reorder-width]')?.textContent).toBe(
      t('reorder.width.3')
    )
    fireEvent.pointerUp(handle as HTMLElement, {
      pointerId: 1,
      clientX: gridWidth - 4,
      clientY: 40
    })
    expect(settings().dashboardLayout.find((cell) => cell.section === 'hot')?.span).toBe(3)
  })

  it('grows a full row from the left edge of the right-hand block', () => {
    withSettings({
      dashboardLayout: settings().dashboardLayout.map((cell) =>
        cell.section === 'quick-launch' || cell.section === 'wearing-now'
          ? { ...cell, span: 3 }
          : cell
      )
    })
    render(<DashboardReorderList />)
    const wearing = screen.getByRole('button', { name: t('settings.dashboard.wearingNow.label') })
    const handle = cardOf(wearing).querySelector('[data-resize-handle="start"]')
    expect(handle).toBeInstanceOf(HTMLElement)
    const list = screen.getByRole('list')
    const gridWidth = 900
    const column = (gridWidth - 14 * 5) / 6
    const grid = {
      width: gridWidth,
      height: 200,
      top: 0,
      left: 0,
      right: gridWidth,
      bottom: 200,
      x: 0,
      y: 0,
      toJSON: () => ({})
    } as DOMRect
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(grid)
    const item = wearing.closest('li')
    expect(item).toBeInstanceOf(HTMLElement)
    vi.spyOn(item as HTMLElement, 'getBoundingClientRect').mockReturnValue({
      ...grid,
      left: gridWidth / 2,
      x: gridWidth / 2,
      width: gridWidth / 2
    })
    const wider = gridWidth - (4 * column + 3 * 14)
    fireEvent.pointerDown(handle as HTMLElement, {
      button: 0,
      pointerId: 1,
      clientX: gridWidth / 2 + 8,
      clientY: 24
    })
    fireEvent.pointerMove(handle as HTMLElement, { pointerId: 1, clientX: wider, clientY: 24 })
    // The block already takes its new width, so it must not also hang out of
    // the list on the left.
    const card = item?.querySelector<HTMLElement>('.reorder-item')
    expect(Number.parseFloat(card?.style.marginLeft ?? '')).toBeCloseTo(0)
    // Nor when the pointer is a little past that width.
    fireEvent.pointerMove(handle as HTMLElement, {
      pointerId: 1,
      clientX: wider - 40,
      clientY: 24
    })
    expect(Number.parseFloat(card?.style.marginLeft ?? '')).toBeCloseTo(0)
    expect(Number.parseFloat(card?.style.width ?? '')).toBeCloseTo(gridWidth - wider)
    fireEvent.pointerUp(handle as HTMLElement, { pointerId: 1, clientX: wider, clientY: 24 })
    expect(settings().dashboardLayout.find((cell) => cell.section === 'wearing-now')?.span).toBe(4)
  })

  it('drops a full-width block onto the side of another and makes both half', () => {
    render(<DashboardReorderList />)
    const list = screen.getByRole('list')
    const grid = {
      width: 900,
      height: 800,
      top: 0,
      left: 0,
      right: 900,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({})
    } as DOMRect
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(grid)
    const boxes: Record<string, DOMRect> = {}
    for (const item of list.querySelectorAll<HTMLElement>('[data-reorder-section]')) {
      const section = item.getAttribute('data-reorder-section') ?? ''
      const index = Object.keys(boxes).length
      boxes[section] = {
        ...grid,
        top: index * 140,
        y: index * 140,
        bottom: index * 140 + 120,
        height: 120
      }
      vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(boxes[section])
    }
    const hot = screen.getByRole('button', {
      name: t('settings.dashboard.hot.label')
    })
    const quick = list.querySelector('[data-reorder-section="quick-launch"]')
    expect(quick).toBeInstanceOf(HTMLElement)
    const before = [...list.querySelectorAll('[data-reorder-section]')].map((item) =>
      item.getAttribute('data-reorder-section')
    )
    fireEvent.pointerDown(hot, { button: 0, pointerId: 1, clientX: 80, clientY: 600 })
    fireEvent.pointerMove(hot, { pointerId: 1, clientX: 800, clientY: 180 })
    expect(quick?.getAttribute('data-drop-side')).toBe('right')
    expect(list.querySelector('[data-drop-marker]')).toBeInstanceOf(HTMLElement)
    expect(list.querySelector('[data-drop-row]')).toBeNull()
    expect(
      [...list.querySelectorAll('[data-reorder-section]')].map((item) =>
        item.getAttribute('data-reorder-section')
      )
    ).toEqual(before)
    fireEvent.pointerUp(hot, { pointerId: 1, clientX: 800, clientY: 180 })
    const saved = settings().dashboardLayout
    const quickIndex = saved.findIndex((cell) => cell.section === 'quick-launch')
    const hotIndex = saved.findIndex((cell) => cell.section === 'hot')
    expect(hotIndex).toBe(quickIndex + 1)
    expect(saved.find((cell) => cell.section === 'quick-launch')?.span).toBe(3)
    expect(saved.find((cell) => cell.section === 'hot')?.span).toBe(3)
  })

  /** Quick launch and the block after it at `spans`, sharing the second row. */
  const onOneRow = (
    first: DashboardSpan,
    second: DashboardSpan
  ): { drag: (section: string, to: [x: number, y: number]) => void } => {
    withSettings({
      dashboardLayout: settings().dashboardLayout.map((cell) =>
        cell.section === 'quick-launch'
          ? { ...cell, span: first }
          : cell.section === 'wearing-now'
            ? { ...cell, span: second }
            : cell
      )
    })
    render(<DashboardReorderList />)
    const list = screen.getByRole('list')
    const box = (left: number, top: number, width: number, height = 80): DOMRect =>
      ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(box(0, 0, 900, 800))
    const place = (section: string, rect: DOMRect): void => {
      const item = list.querySelector(`[data-reorder-section="${section}"]`)
      expect(item).toBeInstanceOf(HTMLElement)
      vi.spyOn(item as HTMLElement, 'getBoundingClientRect').mockReturnValue(rect)
    }
    const shared = first + second <= 6
    place('stats', box(0, 0, 900))
    place('quick-launch', box(0, 100, first * 150 - 14))
    place(
      'wearing-now',
      shared ? box(first * 150, 100, second * 150 - 14) : box(0, 200, second * 150 - 14)
    )
    place('invites', box(0, 300, 900))
    place('hot', box(0, 400, 900))
    place('popular', box(0, 500, 900))
    return {
      drag: (section, [x, y]) => {
        const grip = list.querySelector(`[data-reorder-section="${section}"] [data-reorder-item]`)
        expect(grip).toBeInstanceOf(HTMLElement)
        fireEvent.pointerDown(grip as HTMLElement, {
          button: 0,
          pointerId: 1,
          clientX: 20,
          clientY: 220
        })
        fireEvent.pointerMove(grip as HTMLElement, { pointerId: 1, clientX: x, clientY: y })
        fireEvent.pointerUp(grip as HTMLElement, { pointerId: 1, clientX: x, clientY: y })
      }
    }
  }
  const savedCells = (): string[] =>
    settings().dashboardLayout.map((cell) => `${cell.section}:${cell.span}`)

  it('drops a block into the empty space of a short row, beside what is there', () => {
    const { drag } = onOneRow(3, 6)
    drag('wearing-now', [700, 140])
    expect(savedCells().slice(0, 4)).toEqual([
      'stats:6',
      'quick-launch:3',
      'wearing-now:3',
      'invites:6'
    ])
  })

  it('drops a block into the gap between two blocks of a row', () => {
    const { drag } = onOneRow(2, 2)
    drag('hot', [292, 140])
    expect(savedCells().slice(0, 5)).toEqual([
      'stats:6',
      'quick-launch:3',
      'hot:3',
      'wearing-now:2',
      'invites:6'
    ])
  })

  it('gives a block a row of its own when it is dropped between rows', () => {
    const { drag } = onOneRow(3, 3)
    drag('wearing-now', [700, 240])
    expect(savedCells().slice(0, 4)).toEqual([
      'stats:6',
      'quick-launch:3',
      'wearing-now:6',
      'invites:6'
    ])
  })

  it('leaves a block where it was when it is let go over its own place', () => {
    const { drag } = onOneRow(3, 3)
    const before = savedCells()
    drag('wearing-now', [700, 150])
    expect(savedCells()).toEqual(before)
  })

  it('names the block that was dragged down, not the one that moved up', () => {
    render(<DashboardReorderList />)
    const list = screen.getByRole('list')
    const box = (top: number, height: number): DOMRect =>
      ({ width: 900, height, top, left: 0, right: 900, bottom: top + height }) as DOMRect
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(box(0, 800))
    const blocks = [...list.querySelectorAll<HTMLElement>('[data-reorder-section]')]
    blocks.forEach((item, index) =>
      vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(box(index * 100, 80))
    )
    const quick = screen.getByRole('button', { name: t('settings.dashboard.quickLaunch.label') })
    fireEvent.pointerDown(quick, { button: 0, pointerId: 1, clientX: 80, clientY: 120 })
    fireEvent.pointerMove(quick, { pointerId: 1, clientX: 80, clientY: 700 })
    fireEvent.pointerUp(quick, { pointerId: 1, clientX: 80, clientY: 700 })
    expect(settings().dashboardLayout.at(-1)?.section).toBe('quick-launch')
    expect(
      screen.getByText(
        t('reorder.moved', {
          name: t('settings.dashboard.quickLaunch.label'),
          position: blocks.length,
          count: blocks.length
        })
      )
    ).toBeTruthy()
  })

  it('draws a lone half block at half width and says Half', () => {
    withSettings({
      dashboardLayout: settings().dashboardLayout.map((cell) =>
        cell.section === 'popular' ? { ...cell, span: 3, alone: 'fill' as const } : cell
      )
    })
    render(<DashboardReorderList />)
    const popular = screen.getByRole('button', {
      name: t('settings.dashboard.popular.label')
    })
    const item = popular.closest('li')
    expect(item).toBeInstanceOf(HTMLElement)
    expect(item?.getAttribute('data-span')).toBe('3')
    expect(item?.style.gridColumn).toContain('span 3')
    expect(item?.querySelector('[data-reorder-width]')?.textContent).toBe(t('reorder.width.3'))
    expect(document.querySelector('[data-auto-fill="popular"]')).not.toBeNull()
  })

  it('changes width from the keyboard after the block is pressed', () => {
    withSettings({
      dashboardLayout: settings().dashboardLayout.map((cell) =>
        cell.section === 'popular' ? { ...cell, span: 2 } : cell
      )
    })
    render(<DashboardReorderList />)
    const popular = screen.getByRole('button', {
      name: t('settings.dashboard.popular.label')
    })
    fireEvent.pointerDown(popular, { button: 0, pointerId: 4, clientX: 24, clientY: 24 })
    expect(document.activeElement).toBe(popular)
    fireEvent.keyDown(popular, { key: 'ArrowRight' })
    expect(settings().dashboardLayout.find((cell) => cell.section === 'popular')?.span).toBe(3)
  })

  it('puts three sections on one row when each asks for one column', () => {
    render(<DashboardReorderList />)
    const labels = [
      t('settings.dashboard.quickLaunch.label'),
      t('settings.dashboard.wearingNow.label'),
      t('settings.dashboard.invites.label')
    ]
    for (const label of labels) {
      const button = screen.getByRole('button', { name: label })
      fireEvent.keyDown(button, { key: 'ArrowLeft' })
      fireEvent.keyDown(button, { key: 'ArrowLeft' })
      fireEvent.keyDown(button, { key: 'ArrowLeft' })
    }
    const cells = within(screen.getByRole('list')).getAllByRole('listitem')
    expect(cells.slice(1, 4).map((cell) => cell.getAttribute('data-span'))).toEqual(['2', '2', '2'])
    expect(
      settings()
        .dashboardLayout.slice(1, 4)
        .map((cell) => cell.span)
    ).toEqual([2, 2, 2])
  })

  it('ends reorder mode with Done', () => {
    useUiStore.setState({ reorderMode: true })
    render(<DashboardReorderList />)
    fireEvent.click(screen.getByRole('button', { name: t('reorder.done') }))
    expect(useUiStore.getState().reorderMode).toBe(false)
  })
})

describe('Settings quick reorder panel', () => {
  function open(): HTMLElement {
    render(<QuickReorderMenu />)
    const opener = screen.getByRole('button', { name: t('reorder.setting.open') })
    expect(opener.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(opener)
    expect(opener.getAttribute('aria-expanded')).toBe('true')
    return opener
  }

  it('turns the right-click menu off and on', () => {
    open()
    const group = screen.getByRole('radiogroup', { name: t('reorder.setting.label') })
    fireEvent.click(within(group).getByRole('radio', { checked: false }))
    expect(settings().quickReorder).toBe(false)
    fireEvent.click(within(group).getByRole('radio', { checked: false }))
    expect(settings().quickReorder).toBe(true)
  })

  it('starts reorder mode on the Dashboard, even with the switch off', () => {
    withSettings({ quickReorder: false })
    useUiStore.setState({ activeTab: 'settings' })
    const opener = open()
    fireEvent.click(screen.getByRole('button', { name: t('reorder.setting.start') }))
    expect(useUiStore.getState().reorderMode).toBe(true)
    expect(useUiStore.getState().activeTab).toBe('dashboard')
    expect(opener.getAttribute('aria-expanded')).toBe('false')
  })

  it('resets the order, and folds on Esc with focus back on its button', () => {
    withSettings({ sidebarOrder: ['friends', ...SIDEBAR_PAGES.filter((tab) => tab !== 'friends')] })
    const opener = open()
    fireEvent.click(screen.getByRole('button', { name: t('reorder.reset') }))
    expect(settings().sidebarOrder).toEqual([...SIDEBAR_PAGES])
    fireEvent.keyDown(screen.getByRole('button', { name: t('reorder.reset') }), { key: 'Escape' })
    expect(opener.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(opener)
  })
})
