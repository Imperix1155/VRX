// @vitest-environment jsdom
/**
 * Group sheet banners go through the real image hook. CommunityPages mocks
 * that hook, so a sheet that never paints a loaded banner would still pass.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import type { CommunityGroup, MyGroupsResult } from '@shared/community'
import type { AuthStatus, Platform } from '@shared/types'
import '../i18n'
import { translate as msg } from '../i18n/translate'
import { useFriendsStore } from '../stores/friends'
import GroupsView from './GroupsView'
import SearchView from './SearchView'

type ObserverCallback = ConstructorParameters<typeof IntersectionObserver>[0]

const observers: IntersectionObserverStub[] = []

class IntersectionObserverStub implements IntersectionObserver {
  readonly root = null
  readonly rootMargin: string
  readonly scrollMargin = '0px'
  readonly thresholds = [0]
  readonly unobserve = vi.fn()
  readonly disconnect = vi.fn()
  readonly takeRecords = vi.fn(() => [])
  private readonly callback: ObserverCallback

  constructor(callback: ObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback
    this.rootMargin = options?.rootMargin ?? '0px'
    observers.push(this)
  }

  observe(): void {
    queueMicrotask(() => this.intersect(true))
  }

  intersect(isIntersecting: boolean): void {
    this.callback([{ isIntersecting } as IntersectionObserverEntry], this)
  }
}

vi.stubGlobal('IntersectionObserver', IntersectionObserverStub)

vi.mock('../queries/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/auth')>()),
  useAuthStatus: (platform: Platform) => {
    const data: AuthStatus = {
      platform,
      state: 'authenticated',
      accountId: `${platform}-me`,
      displayName: 'Me'
    }
    return { data, isSuccess: true, isFetching: false, isPending: false }
  }
}))

const BANNER_DATA = 'data:image/png;base64,YmFubmVy'
const ICON_DATA = 'data:image/png;base64,aWNvbg=='

function group(
  platform: Platform,
  name: string,
  extras: Partial<CommunityGroup> = {}
): CommunityGroup {
  return {
    platform,
    groupId: `${platform}-${name}`,
    name,
    code: platform === 'vrchat' ? 'ABCDE.1234' : 'BIG',
    description: `${name} description`,
    imageUrl: `https://files.example/${platform}/${name}-icon.png`,
    bannerUrl: `https://files.example/${platform}/${name}-banner.png`,
    memberCount: 12,
    role: 'member',
    ...extras
  }
}

function renderGroups(groups: Record<Platform, CommunityGroup[]>): void {
  const getAvatar = vi.fn((url: string, rendition?: string) => {
    const dataUrl = url.includes('banner')
      ? BANNER_DATA
      : url.includes('icon')
        ? ICON_DATA
        : `data:image/png;base64,${btoa(url + (rendition ?? ''))}`
    return Promise.resolve({ ok: true as const, dataUrl })
  })
  const bridge = {
    getMyGroups: vi.fn(({ platform }: { platform: Platform }): Promise<MyGroupsResult> =>
      Promise.resolve({ ok: true, platform, groups: groups[platform], complete: true })
    ),
    getAvatar,
    getKeptAvatar: vi.fn(() => Promise.resolve(null))
  }
  Object.defineProperty(window, 'vrx', { value: bridge, configurable: true, writable: true })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <GroupsView />
      </QueryClientProvider>
    </StrictMode>
  )
}

function revealAll(): void {
  for (const observer of observers) observer.intersect(true)
}

afterEach(() => {
  cleanup()
  observers.length = 0
  vi.restoreAllMocks()
  useFriendsStore.setState({ platformFilter: 'all' })
  Reflect.deleteProperty(window, 'vrx')
})

beforeEach(() => {
  observers.length = 0
  useFriendsStore.setState({ platformFilter: 'all' })
})

describe('Groups sheet banner', () => {
  it.each(['vrchat', 'chilloutvr'] as const)(
    'shows the %s group banner that the tile already loaded',
    async (platform) => {
      const item = group(platform, platform === 'vrchat' ? 'Lantern' : "Bragi's Island")
      renderGroups({
        vrchat: platform === 'vrchat' ? [item] : [],
        chilloutvr: platform === 'chilloutvr' ? [item] : []
      })
      const region = await screen.findByRole('region', { name: msg('groups.heading') })
      revealAll()
      const tile = await within(region).findByRole('button')
      await waitFor(() =>
        expect(
          tile
            .querySelector('[data-community-tile-banner]')
            ?.getAttribute('data-community-tile-banner')
        ).toBe('image')
      )

      fireEvent.click(tile)
      const sheet = screen.getByRole('dialog', {
        name: msg('groups.sheetAria', {
          name: item.name,
          platform: platform === 'vrchat' ? 'VRChat' : 'ChilloutVR'
        })
      })
      revealAll()
      await waitFor(() => {
        const banner = sheet.querySelector('img[src="' + BANNER_DATA + '"]')
        expect(banner).not.toBeNull()
      })
    }
  )

  it.each(['vrchat', 'chilloutvr'] as const)(
    'shows the %s group icon on the sheet when the banner cannot be loaded',
    async (platform) => {
      const item = group(
        platform,
        platform === 'vrchat' ? 'Lantern Fallback' : "Bragi's Island Fallback"
      )
      const getAvatar = vi.fn((url: string) => {
        if (url.includes('banner')) return Promise.resolve(null)
        return Promise.resolve({ ok: true as const, dataUrl: ICON_DATA })
      })
      const bridge = {
        getMyGroups: vi.fn(({ platform: asked }: { platform: Platform }): Promise<MyGroupsResult> =>
          Promise.resolve({
            ok: true,
            platform: asked,
            groups: asked === platform ? [item] : [],
            complete: true
          })
        ),
        getAvatar,
        getKeptAvatar: vi.fn(() => Promise.resolve(null))
      }
      Object.defineProperty(window, 'vrx', { value: bridge, configurable: true, writable: true })
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      render(
        <StrictMode>
          <QueryClientProvider client={client}>
            <GroupsView />
          </QueryClientProvider>
        </StrictMode>
      )
      const region = await screen.findByRole('region', { name: msg('groups.heading') })
      const tile = await within(region).findByRole('button')
      await waitFor(() =>
        expect(
          tile
            .querySelector('[data-community-tile-picture]')
            ?.getAttribute('data-community-tile-picture')
        ).toBe('image')
      )
      fireEvent.click(tile)
      const sheet = screen.getByRole('dialog', {
        name: msg('groups.sheetAria', {
          name: item.name,
          platform: platform === 'vrchat' ? 'VRChat' : 'ChilloutVR'
        })
      })
      await waitFor(() => {
        expect(sheet.querySelector('img[src="' + ICON_DATA + '"]')).not.toBeNull()
      })
    }
  )

  it.each(['vrchat', 'chilloutvr'] as const)(
    'replaces a %s sheet banner that fails to draw, then hides a failed icon',
    async (platform) => {
      const item = group(
        platform,
        platform === 'vrchat' ? 'Lantern Draw Fail' : "Bragi's Island Draw Fail"
      )
      renderGroups({
        vrchat: platform === 'vrchat' ? [item] : [],
        chilloutvr: platform === 'chilloutvr' ? [item] : []
      })
      const region = await screen.findByRole('region', { name: msg('groups.heading') })
      const tile = await within(region).findByRole('button')
      fireEvent.click(tile)
      const sheet = screen.getByRole('dialog', {
        name: msg('groups.sheetAria', {
          name: item.name,
          platform: platform === 'vrchat' ? 'VRChat' : 'ChilloutVR'
        })
      })
      const sheetBanner = (): HTMLImageElement | null =>
        sheet.querySelector('img[src="' + BANNER_DATA + '"]')
      await waitFor(() => expect(sheetBanner()).not.toBeNull())

      fireEvent.error(sheetBanner()!)
      await waitFor(() => {
        expect(sheet.querySelector('img[src="' + BANNER_DATA + '"]')).toBeNull()
        expect(sheet.querySelector('img[src="' + ICON_DATA + '"]')).not.toBeNull()
      })

      fireEvent.error(sheet.querySelector('img[src="' + ICON_DATA + '"]')!)
      await waitFor(() => {
        expect(sheet.querySelector('img')).toBeNull()
      })
    }
  )

  it.each(['vrchat', 'chilloutvr'] as const)(
    'shows the %s group icon as the sheet banner when the group has no banner',
    async (platform) => {
      const item = group(
        platform,
        platform === 'vrchat' ? 'Lantern Icon Only' : "Bragi's Island Icon Only",
        { bannerUrl: null }
      )
      renderGroups({
        vrchat: platform === 'vrchat' ? [item] : [],
        chilloutvr: platform === 'chilloutvr' ? [item] : []
      })
      const region = await screen.findByRole('region', { name: msg('groups.heading') })
      const tile = await within(region).findByRole('button')
      fireEvent.click(tile)
      const sheet = screen.getByRole('dialog', {
        name: msg('groups.sheetAria', {
          name: item.name,
          platform: platform === 'vrchat' ? 'VRChat' : 'ChilloutVR'
        })
      })
      await waitFor(() => {
        expect(sheet.querySelector('img[src="' + ICON_DATA + '"]')).not.toBeNull()
        expect(sheet.querySelector('img[src="' + BANNER_DATA + '"]')).toBeNull()
      })
    }
  )
})

describe('Search person sheet picture', () => {
  it('shows the person picture on the sheet after the tile loaded it', async () => {
    const picture = 'https://files.example/person.png'
    const getAvatar = vi.fn(() => Promise.resolve({ ok: true as const, dataUrl: ICON_DATA }))
    Object.defineProperty(window, 'vrx', {
      value: {
        searchCommunity: vi.fn(({ platform }: { platform: Platform }) =>
          Promise.resolve({
            ok: true,
            platform,
            query: 'lumen',
            people: [
              {
                platform,
                userId:
                  platform === 'vrchat'
                    ? 'usr_5a3c1e2d-0000-4000-8000-000000000001'
                    : '5a3c1e2d-0000-4000-8000-000000000002',
                displayName: platform === 'vrchat' ? 'Lumen' : 'Ember',
                imageUrl: picture,
                isFriend: false
              }
            ],
            worlds: []
          })
        ),
        getAvatar,
        getKeptAvatar: vi.fn(() => Promise.resolve(null))
      },
      configurable: true,
      writable: true
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <SearchView />
        </QueryClientProvider>
      </StrictMode>
    )
    const box = screen.getByRole('searchbox', { name: msg('search.aria') })
    fireEvent.change(box, { target: { value: 'lumen' } })
    fireEvent.submit(box.closest('form')!)
    revealAll()
    const tile = await screen.findByRole('button', {
      name: msg('search.openPersonAria', { name: 'Lumen', platform: 'VRChat' })
    })
    revealAll()
    fireEvent.click(tile)
    const sheet = screen.getByRole('dialog', {
      name: msg('profile.aria', { name: 'Lumen', platform: 'VRChat' })
    })
    revealAll()
    await waitFor(() => {
      expect(sheet.querySelector('img[src="' + ICON_DATA + '"]')).not.toBeNull()
    })
  })
})
