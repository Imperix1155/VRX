import { useEffect, useState } from 'react'
import { SEARCH_DEBOUNCE_MS } from '@shared/constants'

/** A typed search as the list applies it: trimmed, a moment after the last
 *  letter, and at once when the field is emptied. */
export function useAppliedSearch(typed: string): string {
  const text = typed.trim()
  const [applied, setApplied] = useState(text)
  if (text === '' && applied !== '') setApplied('')
  useEffect(() => {
    const timeout = setTimeout(() => setApplied(text), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timeout)
  }, [text])
  return applied
}
