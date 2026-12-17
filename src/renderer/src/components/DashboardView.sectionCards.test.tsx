// @vitest-environment jsdom
/**
 * Side-by-side dashboard sections share one header and one card cap.
 * A wide pane is injected because jsdom does not lay out the content pane.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import {
  defaultDashboardLayout,
  type DashboardCell,
  type DashboardSpan
} from '@shared/dashboardLayout'
import type { ExplorePlatformSnapshot, ExploreWorld } from '@shared/explore'
import type { Friend, VrcFriend } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/settings'
import i18n from '../i18n'
import { translate as msg } from '../i18n/translate'
import { queryClient } from '../queries/queryClient'
import { exploreQueryKey } from '../queries/explore'
import { useFriendsStore } from '../stores/friends'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import DashboardView from './DashboardView'

const useFriendsMock = vi.hoisted(() => vi.fn())
const pane = vi.hoisted(() => ({ width: 0 }))

vi.mock('../queries/friends', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/friends')>()),
  useFriends: useFriendsMock
}))
vi.mock('../hooks/useAvatar', () => ({ useAvatar: () => null }))
vi.mock('./DashboardGlance', () => ({
  default: () => <div data-testid="dashboard-glance" />
}))
vi.mock('../hooks/useGlanceVisibility', () => ({
  useGlanceVisibility: () => ({ wearing: false, invites: false })
}))
vi.mock('../queries/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/auth')>()),
  useAuthStatus: (platform: 'vrchat' | 'chilloutvr') => ({
    data: {
      platform,
      state: 'authenticated',
      accountId: `${platform}-test`,
      displayName: 'Test User'
    }
  })
}))
vi.mock('../hooks/usePictureColumns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../hooks/usePictureColumns')>()
  return {
    ...actual,
    useContentWidth: () => pane.width,
    useDashboardNarrow: () => false
  }
})

type QueryStub = { data: Friend[] | undefined; isPending: boolean }

function stubQueries(vrc: QueryStub, cvr: QueryStub): void {
  useFriendsMock.mockImplementation((platform: string) => (platform === 'vrchat' ? vrc : cvr))
}

function makeFriend(overrides: Partial<VrcFriend> = {}): Friend {
  const base: VrcFriend = {
    platform: 'vrchat',
    platformUserId: 'usr_1',
    displayName: 'Alice',
    avatarUrl: null,
    presence: { state: 'in-game' },
    status: 'online',
    statusDescription: null,
    trustRank: 'known',
    instance: null,
    isFavorite: false,
    favoriteGroupIds: [],
    linkedPersonId: null
  }
  return { ...base, ...overrides }
}

function crowd(world: string): Friend[] {
  return [0, 1].map((index) =>
    makeFriend({
      platformUserId: `usr-${world}-${index}`,
      displayName: `${world} ${index}`,
      instance: {
        worldId: `wrld_${world}`,
        instanceId: `wrld_${world}:1~public`,
        worldName: world,
        thumbnailUrl: null,
        type: 'public',
        openness: 'public',
        isGroup: false,
        groupName: null,
        groupId: null,
        groupImageUrl: null,
        region: 'us',
        userCount: 2
      }
    })
  )
}

function seedWorlds(count: number): void {
  const worlds: ExploreWorld[] = Array.from({ length: count }, (_, index) => ({
    platform: 'vrchat',
    worldId: `world-${index}`,
    worldRef: `world-ref-${index}`,
    name: `World ${index}`,
    thumbnailUrl: null,
    activity: { state: 'complete', value: count - index, source: 'vrc-world-occupants' },
    visibleRoomCount: { state: 'complete', value: 1, source: 'visible-rooms' },
    popularity: null,
    sourceOrder: index
  }))
  const source: ExplorePlatformSnapshot = {
    platform: 'vrchat',
    worlds,
    status: 'ready',
    problem: null,
    isStale: false,
    updatedAt: 1
  }
  queryClient.setQueryData(exploreQueryKey('vrchat'), source)
  window.vrx = {
    getExploreWorld: vi.fn(),
    cancelExploreWorld: vi.fn(),
    getExploreImage: vi.fn().mockResolvedValue(null)
  } as unknown as Window['vrx']
}

function layoutWith(
  spans: Partial<Record<DashboardCell['section'], DashboardSpan>>
): DashboardCell[] {
  return defaultDashboardLayout().map((cell) => {
    const span = spans[cell.section]
    return span === undefined ? cell : { ...cell, span, alone: 'keep' }
  })
}

afterEach(() => {
  cleanup()
  pane.width = 0
  useFriendsMock.mockReset()
  useFriendsStore.setState({ platformFilter: 'all' })
  useUiStore.setState({ activeTab: 'dashboard', settingsCategory: 'appearance' })
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  queryClient.removeQueries({ queryKey: ['explore'] })
})

function renderDashboard(options: {
  width: number
  spans: Partial<Record<DashboardCell['section'], DashboardSpan>>
  compact: { hot: boolean; popular: boolean }
}): void {
  pane.width = options.width
  stubQueries(
    { data: ['One', 'Two', 'Three', 'Four'].flatMap((world) => crowd(world)), isPending: false },
    { data: [], isPending: false }
  )
  seedWorlds(6)
  useSettingsStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      dashboardLayout: layoutWith(options.spans),
      dashboardCompact: options.compact,
      hotInstanceThreshold: 2
    }
  })
  render(<DashboardView />)
}

function cardCount(section: HTMLElement, selector: string): number {
  return section.querySelectorAll(selector).length
}

describe('dashboard sections that share a row', () => {
  it('caps half-width picture cards at two and puts People beside View rooms', () => {
    renderDashboard({
      width: 3200,
      spans: { hot: 3, popular: 3 },
      compact: { hot: false, popular: false }
    })
    const hot = screen.getByRole('region', { name: msg('dashboard.sectionHotInstances') })
    const popular = screen.getByRole('region', { name: 'Popular now' })
    expect(cardCount(hot, '[data-hot-card-layout="picture"]')).toBe(2)
    expect(cardCount(popular, '[data-explore-sheet-opener]')).toBe(2)
    expect(
      hot
        .querySelector<HTMLElement>('.dashboard-cards-grid')
        ?.style.getPropertyValue('--dashboard-card-columns')
    ).toBe('2')
    expect(
      popular
        .querySelector<HTMLElement>('.dashboard-cards-grid')
        ?.style.getPropertyValue('--dashboard-card-columns')
    ).toBe('2')
    expect(hot.querySelector('.dashboard-section-header')).not.toBeNull()
    expect(popular.querySelector('.dashboard-section-header')).not.toBeNull()
    const card = within(popular).getAllByRole('button', { name: /view rooms/i })[0]!
    const people = document.getElementById(card.getAttribute('aria-describedby') ?? '')
    const viewRooms = within(card).getByText('View rooms')
    const name = within(card).getByRole('heading', { level: 3 })
    expect(people?.parentElement).toBe(viewRooms.parentElement)
    expect(name.parentElement).not.toBe(viewRooms.parentElement)
  })

  it('ships a short See all label in English and Japanese', async () => {
    renderDashboard({
      width: 3200,
      spans: { hot: 3, popular: 3 },
      compact: { hot: false, popular: false }
    })
    const seeAll = (): HTMLElement =>
      within(screen.getByRole('region', { name: msg('dashboard.sectionHotInstances') })).getByRole(
        'button',
        { name: msg('dashboard.seeAllAria', { count: 4 }) }
      )
    try {
      expect(seeAll().querySelector('.hot-header-see-all-full')?.textContent).toBe('See all 4')
      expect(seeAll().querySelector('.hot-header-see-all-short')?.textContent).toBe('All 4')
      await i18n.changeLanguage('ja')
      expect(seeAll().querySelector('.hot-header-see-all-short')?.textContent).toBe('全4')
      expect(seeAll().querySelector('.hot-header-see-all-full')?.textContent).toBe(
        'すべて表示（4）'
      )
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('keeps a full-width picture row on every column that fits', () => {
    renderDashboard({
      width: 3200,
      spans: { hot: 6, popular: 6 },
      compact: { hot: false, popular: false }
    })
    const hot = screen.getByRole('region', { name: msg('dashboard.sectionHotInstances') })
    const popular = screen.getByRole('region', { name: 'Popular now' })
    expect(cardCount(hot, '[data-hot-card-layout="picture"]')).toBe(4)
    expect(cardCount(popular, '[data-explore-sheet-opener]')).toBeGreaterThan(2)
  })

  it('keeps compact cards at two even when the section is full width', () => {
    renderDashboard({
      width: 3200,
      spans: { hot: 6, popular: 6 },
      compact: { hot: true, popular: true }
    })
    const hot = screen.getByRole('region', { name: msg('dashboard.sectionHotInstances') })
    const popular = screen.getByRole('region', { name: 'Popular now' })
    expect(cardCount(hot, '[data-hot-card-layout="bar"]')).toBe(2)
    expect(cardCount(popular, '[data-explore-card-layout="bar"]')).toBe(2)
    expect(hot.querySelector('[data-hot-card-layout="picture"]')).toBeNull()
  })

  it('reserves the shared header on Quick launch when that section shares a row', () => {
    renderDashboard({
      width: 1200,
      spans: { 'quick-launch': 3, hot: 3 },
      compact: { hot: false, popular: false }
    })
    const launch = document.querySelector('[data-section="quick-launch"]')
    expect(launch?.querySelector('.dashboard-section-header')).not.toBeNull()
  })
})
