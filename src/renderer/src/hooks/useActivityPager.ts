/**
 * Older saved activity, a page at a time (owner, 2026-11-15). The Activity
 * page uses it below its live list and a friend's History uses it for the
 * whole list. It reads this computer's history through main and never a
 * platform.
 *
 * The next page is read ahead, so Show older appears only when there is
 * something to show and shows it at once. A restart (`restartKey` changed)
 * drops everything read so far; an answer for an older run is ignored. A
 * refresh (`refreshKey` changed) reads what is shown again, a stretch at a
 * time (one read up to `ACTIVITY_STRETCH_MAX` rows), and the page after it.
 * Both are replaced once they are here, so a live arrival never folds up what
 * the user has opened.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ActivityEntry,
  ActivityFilter,
  ActivityFriendRef,
  ActivityListQuery,
  ActivityPage,
  ActivityPageCursor
} from '@shared/activity'
import { fetchActivityPage } from '../queries/activity'
import { advanceCursors, mergeActivity } from '../utils/activityPaging'

/** Pages read in a row that held nothing new before the reader waits for a press. */
const MAX_EMPTY_PAGES = 4

export type ActivityPagerStatus = 'idle' | 'loading' | 'failed'

export interface ActivityPagerOptions {
  /** A new value starts over: the scope, the account, a Clear. */
  restartKey: string
  /** A new value reads again what has been read so far. For a list with
   *  nothing live above it (a search). */
  refreshKey?: unknown
  /** Where to start on each platform. Empty means nothing older exists. */
  start: readonly ActivityPageCursor[]
  filter: ActivityFilter
  friends?: readonly ActivityFriendRef[]
  /** Search and dates. Absent reads the scope as it stands. */
  query?: ActivityListQuery
  /** Ids shown elsewhere (the live list): never counted as something new. */
  known?: ReadonlySet<number>
  /** Show the first page without a press (a friend's History). */
  revealFirst?: boolean
}

export interface ActivityPager {
  /** Older entries shown so far, newest first. */
  entries: ActivityEntry[]
  /** A page is ready, or more may exist: show the Show older button. */
  canShowOlder: boolean
  showOlder: () => void
  status: ActivityPagerStatus
  /** The first read has finished (or there was nothing to read). */
  ready: boolean
  retry: () => void
}

interface PagerState {
  key: string
  entries: ActivityEntry[]
  /** Read ahead, not shown yet. */
  next: ActivityEntry[] | null
  /** More pages may exist after `next`. */
  more: boolean
  status: ActivityPagerStatus
  ready: boolean
}

function emptyState(key: string): PagerState {
  return { key, entries: [], next: null, more: false, status: 'idle', ready: false }
}

export function useActivityPager(options: ActivityPagerOptions): ActivityPager {
  const {
    restartKey,
    refreshKey,
    start,
    filter,
    friends,
    query,
    known,
    revealFirst = false
  } = options
  const [state, setState] = useState<PagerState>(() => emptyState(restartKey))
  // A restart shows the empty state in the same render, before any effect.
  if (state.key !== restartKey) setState(emptyState(restartKey))
  const current = state.key === restartKey ? state : emptyState(restartKey)

  /** Each run of the reader has its own number; a late answer is dropped. */
  const run = useRef(0)
  const cursors = useRef<ActivityPageCursor[]>([])
  const reading = useRef(false)
  const shown = current.entries
  const latest = useRef({ filter, friends, known, start, query, refreshKey, shown })
  /** The refresh the pages read so far already include. */
  const refreshed = useRef(refreshKey)
  const refreshing = useRef(false)
  useEffect(() => {
    latest.current = { filter, friends, known, start, query, refreshKey, shown }
  })

  const readPage = useCallback(
    (scope: readonly ActivityPageCursor[], downTo?: number): Promise<ActivityPage> => {
      const { filter, friends, query } = latest.current
      return fetchActivityPage({
        scope: [...scope],
        filter,
        ...(friends === undefined ? {} : { friends: [...friends] }),
        ...(query === undefined ? {} : { query }),
        ...(downTo === undefined ? {} : { downTo })
      })
    },
    []
  )

  /** Read ahead until a page holds something new, or nothing older is left. */
  const readAhead = useCallback(
    async (key: string, reveal: boolean): Promise<void> => {
      if (reading.current || cursors.current.length === 0) return
      const mine = run.current
      reading.current = true
      setState((prev) => (prev.key === key ? { ...prev, status: 'loading' } : prev))
      try {
        let found: ActivityEntry[] = []
        let more = true
        for (let attempt = 0; more && found.length === 0 && attempt < MAX_EMPTY_PAGES; attempt++) {
          const page = await readPage(cursors.current)
          if (mine !== run.current) return
          cursors.current = advanceCursors(cursors.current, page.entries)
          more = page.hasMore
          const { known, shown } = latest.current
          const seen = new Set(shown.map((entry) => entry.id))
          found = page.entries.filter((entry) => !seen.has(entry.id) && !known?.has(entry.id))
        }
        setState((prev) => {
          if (prev.key !== key) return prev
          return reveal
            ? {
                ...prev,
                entries: mergeActivity(found, prev.entries),
                next: null,
                more,
                status: 'idle',
                ready: true
              }
            : { ...prev, next: found, more, status: 'idle', ready: true }
        })
      } catch {
        if (mine !== run.current) return
        setState((prev) => (prev.key === key ? { ...prev, status: 'failed', ready: true } : prev))
      } finally {
        if (mine === run.current) reading.current = false
      }
    },
    [readPage]
  )

  // Start over whenever the key changes, from wherever `start` points now.
  useEffect(() => {
    run.current += 1
    reading.current = false
    refreshing.current = false
    refreshed.current = latest.current.refreshKey
    cursors.current = [...latest.current.start]
    void readAhead(restartKey, revealFirst)
  }, [restartKey, revealFirst, readAhead])

  /**
   * Read what is shown again, and the page after it. A row can come to match
   * anywhere (a late world name, a friend's new name), so the newest page alone
   * would leave some out. When far more came to match than was shown, what was
   * shown stays and Show older fills in what lies between.
   */
  const refresh = useCallback(
    async (key: string): Promise<void> => {
      // What was being read ahead is part of it.
      const mine = ++run.current
      reading.current = true
      refreshing.current = true
      try {
        while (refreshed.current !== latest.current.refreshKey) {
          refreshed.current = latest.current.refreshKey
          const { start, shown } = latest.current
          const downTo = shown.at(-1)?.id
          const again: ActivityEntry[] = []
          let below: ActivityPageCursor[] = [...start]
          let stretch: ActivityPage
          do {
            stretch = await readPage(below, downTo)
            if (mine !== run.current) return
            again.push(...stretch.entries)
            below = advanceCursors(below, stretch.entries)
          } while (stretch.hasMore && stretch.entries.length > 0 && again.length < 2 * shown.length)
          const whole = downTo !== undefined && !stretch.hasMore
          if (whole) below = start.map(({ platform }) => ({ platform, beforeId: downTo }))
          // Read to the end with nothing shown before: there is no page after.
          const atEnd = downTo === undefined && !stretch.hasMore
          const ahead = atEnd ? { entries: [], hasMore: false } : await readPage(below)
          if (mine !== run.current) return
          cursors.current = advanceCursors(below, ahead.entries)
          setState((prev) => {
            if (prev.key !== key) return prev
            // Below `downTo` is only what Show older added meanwhile.
            const kept = whole ? prev.entries.filter((entry) => entry.id < downTo) : prev.entries
            const listed = mergeActivity(kept, again)
            const oldest = listed.at(-1)?.id ?? Infinity
            const next = ahead.entries.filter((entry) => entry.id < oldest)
            return {
              ...prev,
              entries: mergeActivity(
                listed,
                ahead.entries.filter((entry) => entry.id > oldest)
              ),
              next: next.length === 0 && ahead.hasMore ? null : next,
              more: ahead.hasMore,
              status: 'idle',
              ready: true
            }
          })
        }
      } catch {
        if (mine !== run.current) return
        // What is shown stays, and the next change asks again.
        setState((prev) => {
          if (prev.key !== key) return prev
          return { ...prev, status: prev.ready ? 'idle' : 'failed', ready: true }
        })
      } finally {
        if (mine === run.current) {
          reading.current = false
          refreshing.current = false
        }
      }
    },
    [readPage]
  )

  // A change during a refresh is seen when that one ends.
  useEffect(() => {
    if (refreshed.current !== refreshKey && !refreshing.current) void refresh(restartKey)
  }, [refreshKey, restartKey, refresh])

  // Once a page is shown, keep the one after it read ahead, so the button
  // knows whether to stay. Looked at after every read: one that was running
  // when the page was shown did not read further.
  const needsAhead =
    current.ready && current.status === 'idle' && current.next === null && current.more
  useEffect(() => {
    if (needsAhead) void readAhead(restartKey, false)
  }, [needsAhead, current, restartKey, readAhead])

  const showOlder = useCallback((): void => {
    setState((prev) => {
      if (prev.key !== restartKey || prev.next === null) return prev
      return { ...prev, entries: mergeActivity(prev.next, prev.entries), next: null }
    })
  }, [restartKey])

  const showsNothingYet = current.entries.length === 0
  const retry = useCallback((): void => {
    void readAhead(restartKey, revealFirst && showsNothingYet)
  }, [restartKey, revealFirst, showsNothingYet, readAhead])

  const nextCount = current.next?.length ?? 0
  return {
    entries: current.entries,
    // A page is waiting, or the reader stopped after several pages that held
    // nothing new and more are left.
    canShowOlder: nextCount > 0 || (current.next !== null && current.more),
    showOlder,
    status: current.status,
    // With nowhere to start there is nothing to wait for.
    ready: current.ready || start.length === 0,
    retry
  }
}
