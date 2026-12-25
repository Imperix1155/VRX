// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRef } from 'react'
import {
  AVATAR_MAX_RETRIES,
  AVATAR_RENDERER_CACHE_MAX_BYTES,
  AVATAR_RETRY_DELAY_MS,
  AvatarDataCache,
  useAvatar,
  useAvatarImage
} from './useAvatar'
import { stubBridge } from '../test-utils/stubBridge'

type ObserverCallback = ConstructorParameters<typeof IntersectionObserver>[0]

const observers: IntersectionObserverStub[] = []

class IntersectionObserverStub implements IntersectionObserver {
  readonly root = null
  readonly rootMargin: string
  readonly scrollMargin = '0px'
  readonly thresholds = [0]
  readonly observe = vi.fn()
  readonly unobserve = vi.fn()
  readonly disconnect = vi.fn()
  readonly takeRecords = vi.fn(() => [])
  private readonly callback: ObserverCallback

  constructor(callback: ObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback
    this.rootMargin = options?.rootMargin ?? '0px'
    observers.push(this)
  }

  intersect(isIntersecting: boolean): void {
    this.callback([{ isIntersecting } as IntersectionObserverEntry], this)
  }
}

vi.stubGlobal('IntersectionObserver', IntersectionObserverStub)

function Harness({ url, rendition }: { url: string; rendition?: 'avatar' }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const dataUrl = useAvatar(url, ref, rendition)
  return (
    <div ref={ref} data-testid="target">
      {dataUrl ?? 'placeholder'}
    </div>
  )
}

afterEach(() => {
  cleanup()
  observers.length = 0
  vi.restoreAllMocks()
})

describe('useAvatar', () => {
  it('waits for near-visibility, then shares one bridge request per URL', async () => {
    const getAvatar = vi
      .fn()
      .mockResolvedValue({ ok: true, dataUrl: 'data:image/png;base64,YXZhdGFy' })
    window.vrx = stubBridge({ getAvatar })
    const url = 'https://files.vrchat.cloud/avatar/hook-test.png'

    const first = render(<Harness url={url} />)
    expect(getAvatar).not.toHaveBeenCalled()
    expect(observers[0]?.rootMargin).toBe('200px')

    observers[0]?.intersect(true)
    await waitFor(() => expect(screen.getByTestId('target').textContent).toContain('data:image'))
    expect(getAvatar).toHaveBeenCalledTimes(1)

    first.unmount()
    render(<Harness url={url} />)
    observers.at(-1)?.intersect(true)
    await waitFor(() => expect(screen.getByTestId('target').textContent).toContain('data:image'))
    expect(getAvatar).toHaveBeenCalledTimes(1)
  })

  it('counts an empty address as no picture', () => {
    render(<StatusHarness url="" />)
    expect(screen.getByText('none')).toBeTruthy()
    expect(observers).toHaveLength(0)
  })

  it('asks for the small avatar copy separately from the full picture', async () => {
    const getAvatar = vi.fn((_url: string, rendition?: 'avatar') =>
      Promise.resolve({
        ok: true,
        dataUrl:
          rendition === 'avatar'
            ? 'data:image/jpeg;base64,c21hbGw='
            : 'data:image/png;base64,YmlnZw=='
      })
    )
    window.vrx = stubBridge({ getAvatar })
    const url = 'https://files.vrchat.cloud/avatar/rendition-test.png'

    render(<Harness url={url} rendition="avatar" />)
    observers.at(-1)?.intersect(true)
    await waitFor(() => expect(screen.getByTestId('target').textContent).toContain('image/jpeg'))
    expect(getAvatar).toHaveBeenLastCalledWith(url, 'avatar')
    cleanup()

    render(<Harness url={url} />)
    observers.at(-1)?.intersect(true)
    await waitFor(() => expect(screen.getByTestId('target').textContent).toContain('image/png'))
    expect(getAvatar).toHaveBeenLastCalledWith(url)
    expect(getAvatar).toHaveBeenCalledTimes(2)
  })

  it('does not cache a null result, so a later mount retries successfully', async () => {
    const getAvatar = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ok: true, dataUrl: 'data:image/png;base64,cmV0cnk=' })
    window.vrx = stubBridge({ getAvatar })
    const url = 'https://files.vrchat.cloud/avatar/retry-after-null.png'

    const first = render(<Harness url={url} />)
    observers.at(-1)?.intersect(true)
    await waitFor(() => expect(getAvatar).toHaveBeenCalledTimes(1))
    first.unmount()

    render(<Harness url={url} />)
    observers.at(-1)?.intersect(true)
    await waitFor(() => expect(screen.getByTestId('target').textContent).toContain('data:image'))
    expect(getAvatar).toHaveBeenCalledTimes(2)
  })

  it('bounds successful renderer entries with least-recently-used eviction', async () => {
    const getAvatar = vi.fn(async (url: string) => ({
      ok: true as const,
      dataUrl: `data:image/png;base64,${url}`
    }))
    window.vrx = stubBridge({ getAvatar })
    const urls = Array.from(
      { length: 201 },
      (_, index) => `https://files.abinteractive.net/avatar/lru-${index}.png`
    )

    for (const url of urls) {
      const view = render(<Harness url={url} />)
      observers.at(-1)?.intersect(true)
      await waitFor(() => expect(screen.getByTestId('target').textContent).toContain('data:image'))
      view.unmount()
    }
    render(<Harness url={urls[0]!} />)
    observers.at(-1)?.intersect(true)
    await waitFor(() => expect(screen.getByTestId('target').textContent).toContain('data:image'))

    expect(getAvatar).toHaveBeenCalledTimes(urls.length + 1)
  })

  it('counts a picture that cannot be drawn as none, and does not keep it', async () => {
    const getAvatar = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, dataUrl: 'data:image/png;base64,broken' })
      .mockResolvedValueOnce({ ok: true, dataUrl: 'data:image/png;base64,d2hvbGU=' })
    window.vrx = stubBridge({ getAvatar })
    const url = 'https://files.vrchat.cloud/avatar/damaged.png'

    const first = render(<StatusHarness url={url} />)
    observers.at(-1)?.intersect(true)
    await screen.findByText('none')
    first.unmount()

    render(<StatusHarness url={url} />)
    observers.at(-1)?.intersect(true)
    await screen.findByText('data:image/png;base64,d2hvbGU=')
  })

  describe('after a failure that may pass', () => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())
    const later = (ms: number): Promise<void> =>
      act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

    it('asks again while the picture is near the screen, a bounded number of times', async () => {
      const getAvatar = vi.fn().mockResolvedValue(null)
      window.vrx = stubBridge({ getAvatar })
      const url = 'https://files.vrchat.cloud/avatar/retry-test.png'
      const view = render(<Harness url={url} />)
      observers[0]!.intersect(true)
      for (let asked = 1; asked <= AVATAR_MAX_RETRIES + 1; asked++) {
        await later(AVATAR_RETRY_DELAY_MS - 1)
        expect(getAvatar).toHaveBeenCalledTimes(asked)
        await later(1)
      }
      expect(getAvatar).toHaveBeenCalledTimes(AVATAR_MAX_RETRIES + 1)

      getAvatar.mockResolvedValue({ ok: true, dataUrl: 'data:image/png;base64,b2s=' })
      view.unmount()
      render(<Harness url={url} />)
      observers.at(-1)!.intersect(true)
      await later(0)
      expect(screen.getByTestId('target').textContent).toContain('data:image')
    })

    it('waits for a picture that scrolled away to come back', async () => {
      const getAvatar = vi.fn().mockResolvedValue(null)
      window.vrx = stubBridge({ getAvatar })
      render(<Harness url="https://files.vrchat.cloud/avatar/scrolled.png" />)
      observers[0]!.intersect(true)
      await later(0)
      observers[0]!.intersect(false)
      await later(AVATAR_RETRY_DELAY_MS)
      expect(getAvatar).toHaveBeenCalledTimes(1)
      observers[0]!.intersect(true)
      await later(0)
      expect(getAvatar).toHaveBeenCalledTimes(2)
    })

    it('forgets the next try once the picture is gone', async () => {
      const getAvatar = vi.fn().mockResolvedValue(null)
      window.vrx = stubBridge({ getAvatar })
      const view = render(<Harness url="https://files.vrchat.cloud/avatar/unmount.png" />)
      observers[0]!.intersect(true)
      await later(0)
      view.unmount()
      await later(AVATAR_RETRY_DELAY_MS)
      expect(getAvatar).toHaveBeenCalledTimes(1)
    })
  })
})

function StatusHarness({ url }: { url: string }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const image = useAvatarImage(url, ref)
  return (
    <div ref={ref} data-testid={`status-${url.split('/').at(-3)}`}>
      {image.dataUrl ?? (image.pending ? 'pending' : 'none')}
      {image.instant ? ' instant' : ''}
    </div>
  )
}

const apiUrl = (name: string): string => `https://api.vrchat.cloud/api/1/image/file_${name}/1/256`

describe('useAvatar with VRChat API-host pictures', () => {
  it('shows a picture main already keeps without lining up a download', async () => {
    const getAvatar = vi.fn()
    const getKeptAvatar = vi
      .fn()
      .mockResolvedValue({ ok: true, dataUrl: 'data:image/png;base64,a2VwdA==' })
    window.vrx = stubBridge({ getAvatar, getKeptAvatar })
    const url = apiUrl('kept')

    render(<StatusHarness url={url} />)
    expect(screen.getByTestId('status-file_kept').textContent).toBe('pending')
    observers.at(-1)?.intersect(true)
    await waitFor(() =>
      expect(screen.getByTestId('status-file_kept').textContent).toContain('data:image')
    )
    expect(getKeptAvatar).toHaveBeenCalledWith(url)
    expect(getAvatar).not.toHaveBeenCalled()

    // Back on the page later: shown on the first render, without a fade.
    cleanup()
    render(<StatusHarness url={url} />)
    expect(screen.getByTestId('status-file_kept').textContent).toContain(' instant')
    expect(getKeptAvatar).toHaveBeenCalledTimes(1)
  })

  it('never downloads a picture whose tile left before its turn', async () => {
    const answers = new Map<string, (value: { ok: true; dataUrl: string }) => void>()
    const getAvatar = vi.fn(
      (url: string) =>
        new Promise<{ ok: true; dataUrl: string }>((resolve) => answers.set(url, resolve))
    )
    const getKeptAvatar = vi.fn().mockResolvedValue(null)
    window.vrx = stubBridge({ getAvatar, getKeptAvatar })
    const [one, two, three] = [apiUrl('one'), apiUrl('two'), apiUrl('three')]

    const first = render(<StatusHarness url={one} />)
    observers.at(-1)?.intersect(true)
    const second = render(<StatusHarness url={two} />)
    observers.at(-1)?.intersect(true)
    const third = render(<StatusHarness url={three} />)
    observers.at(-1)?.intersect(true)
    await waitFor(() => expect(getAvatar).toHaveBeenCalledTimes(2))
    expect(getAvatar.mock.calls.map(([url]) => url)).toEqual([one, two])

    // The user opens another page before the third picture's turn.
    third.unmount()
    answers.get(one)!({ ok: true, dataUrl: 'data:image/png;base64,b25l' })
    answers.get(two)!({ ok: true, dataUrl: 'data:image/png;base64,dHdv' })
    await waitFor(() =>
      expect(screen.getByTestId('status-file_two').textContent).toContain('data:image')
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(getAvatar).toHaveBeenCalledTimes(2)
    first.unmount()
    second.unmount()
  })
})

describe('AvatarDataCache byte budget (issue 370)', () => {
  it('evicts least recently used entries by total size', () => {
    const cache = new AvatarDataCache(200, 10)
    cache.set('a', '1234')
    cache.set('b', '1234')
    expect(cache.get('a')).toBe('1234') // a is now most recent
    cache.set('c', '1234') // 12 > 10 → evict b
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')).toBe('1234')
    expect(cache.retainedBytes).toBe(8)
  })

  it('still honours the entry-count cap', () => {
    const cache = new AvatarDataCache(2, 1000)
    cache.set('a', 'x')
    cache.set('b', 'x')
    cache.set('c', 'x')
    expect(cache.size).toBe(2)
    expect(cache.get('a')).toBeUndefined()
  })

  it('does not retain a value larger than the whole budget, and replaces in place', () => {
    const cache = new AvatarDataCache(200, 4)
    cache.set('a', '12345')
    expect(cache.size).toBe(0)
    cache.set('a', '12')
    cache.set('a', '1234')
    expect(cache.retainedBytes).toBe(4)
    expect(cache.size).toBe(1)
  })

  it('defaults to a 48 MiB budget', () => {
    expect(AVATAR_RENDERER_CACHE_MAX_BYTES).toBe(48 * 1024 * 1024)
  })
})
