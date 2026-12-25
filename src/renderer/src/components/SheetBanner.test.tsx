// @vitest-environment jsdom
/** The banner with the real picture hook, which the page tests replace. */
import { StrictMode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommunityGroup } from '@shared/community'
import type { Platform } from '@shared/types'
import '../i18n'
import { translate as msg } from '../i18n/translate'
import { clientWrapper, newClient } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import GroupsView from './GroupsView'
import SheetBanner from './SheetBanner'

/** Everything asked about is in view. */
class InView implements Partial<IntersectionObserver> {
  readonly disconnect = vi.fn()
  constructor(private readonly tell: IntersectionObserverCallback) {}
  observe(): void {
    queueMicrotask(() =>
      this.tell([{ isIntersecting: true } as IntersectionObserverEntry], this as never)
    )
  }
}

/** What main has for each address; for any other it has no picture. */
let pictures: Record<string, string>
const getAvatar = vi.fn((url: string) =>
  Promise.resolve(
    pictures[url] === undefined ? null : { ok: true as const, dataUrl: pictures[url] }
  )
)
const image = (within: HTMLElement): HTMLImageElement | null => within.querySelector('img')

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', InView)
  getAvatar.mockClear()
  window.vrx = stubBridge({ getAvatar })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SheetBanner', () => {
  /** Pictures are kept for the session, so each test has addresses of its own. */
  function show(name: string, url: string | null): HTMLElement {
    render(
      <StrictMode>
        <SheetBanner
          picture={{ url, rendition: 'picture' }}
          fallback={{ url: `https://files.example/${name}-icon.png`, rendition: 'original' }}
          height="h-[120px]"
          title={name}
          pills={['VRChat']}
        />
      </StrictMode>
    )
    return screen.getByTestId('sheet-banner')
  }

  it('shows the fallback for a picture that does not draw, and none once that fails too', async () => {
    pictures = {
      'https://files.example/a-banner.png': 'data:image/png;base64,YmFubmVy',
      'https://files.example/a-icon.png': 'data:image/png;base64,aWNvbg=='
    }
    const banner = show('a', 'https://files.example/a-banner.png')
    await waitFor(() => expect(image(banner)?.src).toBe('data:image/png;base64,YmFubmVy'))
    expect(getAvatar).not.toHaveBeenCalledWith('https://files.example/a-icon.png')
    fireEvent.error(image(banner)!)
    await waitFor(() => expect(image(banner)?.src).toBe('data:image/png;base64,aWNvbg=='))
    fireEvent.error(image(banner)!)
    expect(image(banner)).toBeNull()
    expect(within(banner).getByRole('heading', { name: 'a' })).toBeTruthy()
  })

  it.each([
    ['is none', 'b', null],
    ['cannot be loaded', 'c', 'https://files.example/c-missing.png']
  ])('shows the fallback when there %s', async (_, name, url) => {
    pictures = { [`https://files.example/${name}-icon.png`]: 'data:image/png;base64,aWNvbg==' }
    const banner = show(name, url)
    await waitFor(() => expect(image(banner)?.src).toBe('data:image/png;base64,aWNvbg=='))
  })
})

it('shows a group’s banner on its sheet, the one its tile already loaded', async () => {
  const group: CommunityGroup = {
    platform: 'chilloutvr',
    groupId: 'lantern',
    name: 'Lantern',
    code: 'BIG',
    description: null,
    imageUrl: 'https://files.example/lantern-icon.png',
    bannerUrl: 'https://files.example/lantern-banner.png',
    memberCount: 12,
    role: 'member'
  }
  pictures = {
    'https://files.example/lantern-icon.png': 'data:image/png;base64,aWNvbg==',
    'https://files.example/lantern-banner.png': 'data:image/png;base64,YmFubmVy'
  }
  window.vrx = stubBridge({
    getAvatar,
    getMyGroups: ({ platform }: { platform: Platform }) =>
      Promise.resolve({
        ok: true,
        platform,
        groups: platform === group.platform ? [group] : [],
        complete: true
      })
  })
  render(<GroupsView />, { wrapper: clientWrapper(newClient()) })
  const tile = await screen.findByRole('button', {
    name: msg('groups.openAria', { name: 'Lantern', platform: 'ChilloutVR' })
  })
  await waitFor(() => expect(tile.querySelector('img[src$="YmFubmVy"]')).not.toBeNull())
  getAvatar.mockClear()
  fireEvent.click(tile)
  expect(image(screen.getByRole('dialog'))?.src).toBe('data:image/png;base64,YmFubmVy')
  expect(getAvatar).not.toHaveBeenCalled()
})
