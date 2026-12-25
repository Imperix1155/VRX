const CONTROLS = 'button, a[href], input, select, textarea, [tabindex="0"]'

/** The browser knows best what can have focus: nothing gone, off, hidden or inert. */
function take(element: Element | null | undefined): boolean {
  if (!(element instanceof HTMLElement) || element === document.body) return false
  if (element.isConnected) element.focus({ preventScroll: true })
  return document.activeElement === element
}

/**
 * Asked as a dialog opens; the answer gives focus back once it is gone: to the
 * control that opened it, or, when that can't have it any more, to the same
 * person's row, then to the nearest control in the sheet or panel it was in,
 * and at last to the page.
 */
export function rememberFocus(): () => void {
  const opener = document.activeElement
  const personKey = opener?.closest<HTMLElement>('[data-person-key]')?.dataset.personKey
  const panel = opener?.closest('[role="dialog"], dialog')
  const around: Element[] = []
  for (let part = opener?.parentElement; part && panel?.contains(part); part = part.parentElement)
    around.push(part)
  return () => {
    const row = [...document.querySelectorAll<HTMLElement>('[data-person-key]')].find(
      ({ dataset }) => personKey !== undefined && dataset.personKey === personKey
    )
    if (take(opener) || take(row?.querySelector('[data-drawer-opener]'))) return
    if (around.some((part) => [...part.querySelectorAll(CONTROLS)].some(take))) return
    take(document.querySelector('main'))
  }
}
