import { useEffect, useState } from 'react'

/** How long a result shows before the button offers the copy again. */
const RESULT_MS = 2_000

export type CopyState = 'idle' | 'copied' | 'failed'

/** Copies text to the clipboard and says for a moment whether it worked.
 *  `keepFailure` leaves a failure on screen until the next try. */
export function useCopy(keepFailure = false): [CopyState, (text: string) => void] {
  const [state, setState] = useState<CopyState>('idle')
  const passes = state === 'copied' || (state === 'failed' && !keepFailure)
  useEffect(() => {
    if (!passes) return
    const timer = setTimeout(() => setState('idle'), RESULT_MS)
    return () => clearTimeout(timer)
  }, [passes])
  const copy = async (text: string): Promise<void> => {
    setState('idle')
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      setState('failed')
    }
  }
  return [state, (text) => void copy(text)]
}
