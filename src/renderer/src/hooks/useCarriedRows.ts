/**
 * The rows a refreshed first page held while its list was open.
 *
 * A paged list shows a first page that follows main's change notice, then
 * older pages read on "Show older". The first page holds only the newest
 * rows, so each new row pushes the oldest one off it. With older pages
 * shown, that row is on neither: it would vanish from the middle of the
 * list, and "Show older" continues below it, so it would never come back.
 *
 * Every list built that way (the Activity list, the instance log) keeps its
 * first page's rows here and shows them between the first page and the older
 * pages. A row seen again is kept in its newest form.
 *
 * Another `resetKey` drops them and starts from the page showing then, so the
 * next arrival cannot drop a row that was never kept. A caller therefore puts
 * that page right before it changes the key, or takes it away.
 */
import { useState } from 'react'

interface Carried<T, K> {
  resetKey: string
  /** The first page these rows were last taken from. */
  from: readonly T[] | undefined
  rows: ReadonlyMap<K, T>
}

export function useCarriedRows<T, K>(
  firstPage: readonly T[] | undefined,
  keyOf: (row: T) => K,
  resetKey: string
): ReadonlyMap<K, T> {
  const [state, setState] = useState<Carried<T, K>>(() => ({
    resetKey,
    from: undefined,
    rows: new Map()
  }))
  const kept = state.resetKey === resetKey ? state.rows : new Map<K, T>()
  let next = state
  if (state.resetKey !== resetKey || state.from !== firstPage) {
    const added = (firstPage ?? []).map((row) => [keyOf(row), row] as const)
    next = {
      resetKey,
      from: firstPage,
      rows: added.length === 0 ? kept : new Map([...kept, ...added])
    }
    // Adjusted while rendering, so the list never paints a frame without them.
    setState(next)
  }
  return next.rows
}
