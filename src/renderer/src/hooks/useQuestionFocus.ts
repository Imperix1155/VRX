import { useEffect, useRef, type RefObject } from 'react'

/**
 * Keyboard focus for a question that takes the place of the button that asks
 * it: on Cancel when it opens, so it is read out, and on that button again when
 * it closes. Without this, removing the pressed button drops focus to the page.
 */
export function useQuestionFocus(asking: boolean): {
  askRef: RefObject<HTMLButtonElement | null>
  cancelRef: RefObject<HTMLButtonElement | null>
} {
  const askRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const asked = useRef(false)
  useEffect(() => {
    if (asking) cancelRef.current?.focus()
    // Only focus that fell to the page: another question may have taken it.
    else if (asked.current && document.activeElement === document.body) askRef.current?.focus()
    asked.current = asking
  }, [asking])
  return { askRef, cancelRef }
}
