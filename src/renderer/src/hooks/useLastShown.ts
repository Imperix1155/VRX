import { useState } from 'react'

interface LastShown<T> {
  /** Null only before the first opening. */
  item: T | null
  open: boolean
  /** For a `key`: every opening is a new one and starts afresh. */
  opening: number
}

/** What a sheet or friend details shows: the last item stays while it slides out. */
export function useLastShown<T>(item: T | null): LastShown<T> {
  const open = item !== null
  const [last, setLast] = useState({ item, open, opening: 0 })
  if (open !== last.open || (open && item !== last.item))
    setLast({ item: item ?? last.item, open, opening: last.opening + (last.open ? 0 : 1) })
  return last
}
