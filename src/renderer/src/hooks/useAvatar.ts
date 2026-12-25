import { useEffect, useState, type RefObject } from 'react'
import { canDraw } from '../utils/canDraw'
import { apiImageQueue, DROPPED, isApiImageUrl, type QueuedResult } from './apiImageQueue'

const AVATAR_RENDERER_CACHE_MAX_ENTRIES = 200
/** Aggregate data-URL budget for the renderer copy (#370); mirrors main's. */
export const AVATAR_RENDERER_CACHE_MAX_BYTES = 48 * 1024 * 1024
/** Just past main's 30 s negative cache, so a retry can reach the network again. */
export const AVATAR_RETRY_DELAY_MS = 31_000
/** Bounded: a permanently missing image stops after this many re-attempts. */
export const AVATAR_MAX_RETRIES = 3

/**
 * LRU of successful avatar data URLs, bounded by entry count AND total size
 * (data-URL characters ≈ bytes, base64 is ASCII). An entry larger than the
 * whole budget is not retained.
 */
export class AvatarDataCache {
  private readonly entries = new Map<string, string>()
  private bytes = 0

  constructor(
    private readonly maxEntries = AVATAR_RENDERER_CACHE_MAX_ENTRIES,
    private readonly maxBytes = AVATAR_RENDERER_CACHE_MAX_BYTES
  ) {}

  get size(): number {
    return this.entries.size
  }

  get retainedBytes(): number {
    return this.bytes
  }

  /** Read and mark most recently used. */
  get(url: string): string | undefined {
    const value = this.entries.get(url)
    if (value === undefined) return undefined
    this.entries.delete(url)
    this.entries.set(url, value)
    return value
  }

  /** Read without changing the eviction order (safe during render). */
  peek(url: string): string | undefined {
    return this.entries.get(url)
  }

  set(url: string, dataUrl: string): void {
    this.delete(url)
    if (dataUrl.length > this.maxBytes) return
    this.entries.set(url, dataUrl)
    this.bytes += dataUrl.length
    while (this.entries.size > this.maxEntries || this.bytes > this.maxBytes) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) return
      this.delete(oldest)
    }
  }

  private delete(url: string): void {
    const value = this.entries.get(url)
    if (value === undefined) return
    this.bytes -= value.length
    this.entries.delete(url)
  }
}

const avatarData = new AvatarDataCache()
const avatarRequests = new Map<string, Promise<QueuedResult>>()
let nextWatcher = 0

/**
 * `avatar` is the small copy for round friend pictures. `picture` is the sharp,
 * card-sized copy for world and avatar pictures on cards, tiles and banners.
 * Everything else keeps the original.
 */
export type AvatarRendition = 'original' | 'avatar' | 'picture'

function cacheKey(url: string, rendition: AvatarRendition): string {
  return rendition === 'original' ? url : `${rendition}\u0000${url}`
}

/** `getKeptAvatar` answers with a copy main already keeps (memory or disk), never a download. */
function askMain(
  method: 'getAvatar' | 'getKeptAvatar',
  url: string,
  rendition: AvatarRendition
): Promise<string | null> {
  return (rendition === 'original' ? window.vrx[method](url) : window.vrx[method](url, rendition))
    .then((result) => result?.dataUrl ?? null)
    .catch(() => null)
}

/**
 * Reads one picture into `avatarData`. A VRChat API-host one is first looked up among
 * the copies main keeps; only a real download waits in `apiImageQueue`, which may drop
 * it (`DROPPED`) once no tile wants it. One that can't be drawn counts as none.
 */
async function readAvatar(
  key: string,
  url: string,
  rendition: AvatarRendition
): Promise<QueuedResult> {
  const result = isApiImageUrl(url)
    ? ((await askMain('getKeptAvatar', url, rendition)) ??
      (await apiImageQueue.enqueue(key, () => askMain('getAvatar', url, rendition))))
    : await askMain('getAvatar', url, rendition)
  if (typeof result !== 'string') return result
  if (!(await canDraw(result))) return null
  avatarData.set(key, result)
  return result
}

/** One shared request per picture. */
function requestAvatar(url: string, rendition: AvatarRendition): Promise<QueuedResult> {
  const key = cacheKey(url, rendition)
  const kept = avatarData.get(key)
  if (kept !== undefined) return Promise.resolve(kept)
  const pending = avatarRequests.get(key)
  if (pending !== undefined) return pending
  const request = readAvatar(key, url, rendition).finally(() => avatarRequests.delete(key))
  avatarRequests.set(key, request)
  return request
}

export interface AvatarImage {
  /** The picture as a data URL, or null while it loads or when there is none. */
  dataUrl: string | null
  /** True until the first answer for this picture: show a loading look, not "no picture". */
  pending: boolean
  /** True when the picture was already in memory at first render: show it without a fade. */
  instant: boolean
}

/**
 * Load a picture only when its observed element nears the viewport. A picture
 * already loaded this session shows on the first render, and one on screen stays when
 * the shared memory lets it go. VRChat API-host pictures wait in `apiImageQueue`,
 * which serves on-screen tiles first.
 */
export function useAvatarImage(
  url: string | null,
  targetRef: RefObject<Element | null>,
  rendition: AvatarRendition = 'original'
): AvatarImage {
  // An empty address is none.
  const key = url ? cacheKey(url, rendition) : null
  const [answer, setAnswer] = useState<Omit<AvatarImage, 'pending'> & { key: string }>()
  let current = answer?.key === key ? answer : undefined
  if (current === undefined && key !== null) {
    const kept = avatarData.peek(key)
    if (kept !== undefined) setAnswer((current = { key, dataUrl: kept, instant: true }))
  }
  const dataUrl = current?.dataUrl ?? null
  const wanted = dataUrl === null ? url : null

  useEffect(() => {
    const target = targetRef.current
    if (!wanted || target === null) return
    const key = cacheKey(wanted, rendition)
    const queued = isApiImageUrl(wanted)
    const watcher = ++nextWatcher
    let isNear = false
    let asked = false
    let retries = 0
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let gone = false
    const ask = (): void => {
      if (!isNear || asked) return
      asked = true
      void requestAvatar(wanted, rendition).then((result) => {
        if (gone) return
        // Another tile's wait for this picture was dropped as it left.
        if (result === DROPPED) return again()
        setAnswer({ key, dataUrl: result, instant: false })
        // A failure may pass (network, rate limit); main remembers it for a while.
        if (result === null && retries < AVATAR_MAX_RETRIES) {
          retries += 1
          retryTimer = setTimeout(again, AVATAR_RETRY_DELAY_MS)
        }
      })
    }
    const again = (): void => {
      asked = false
      ask()
    }
    const observer = new IntersectionObserver(
      (entries) => {
        isNear = entries.at(-1)!.isIntersecting
        // Queued pictures follow their tile: on screen first, scrolled away wait.
        if (queued) apiImageQueue.watch(key, watcher, isNear)
        ask()
      },
      { rootMargin: '200px' }
    )
    observer.observe(target)
    return () => {
      gone = true
      clearTimeout(retryTimer)
      observer.disconnect()
      if (queued) apiImageQueue.release(key, watcher)
    }
  }, [rendition, targetRef, wanted])

  return {
    dataUrl,
    pending: key !== null && current === undefined,
    instant: current?.instant === true
  }
}

/** Load an avatar only when its observed element enters the near viewport. */
export function useAvatar(
  url: string | null,
  targetRef: RefObject<Element | null>,
  rendition: AvatarRendition = 'original'
): string | null {
  return useAvatarImage(url, targetRef, rendition).dataUrl
}
