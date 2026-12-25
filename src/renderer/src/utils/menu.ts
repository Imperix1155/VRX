/** The keys of an open menu: the arrows step through its items, going round at
 *  either end, and Tab closes it on its way out. */
export function onMenuKey(event: React.KeyboardEvent<HTMLElement>, close: () => void): void {
  if (event.key === 'Tab') close()
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const step = event.key === 'ArrowDown' ? 1 : -1
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
  const at = items.findIndex((item) => item === document.activeElement)
  // With focus on none of them, Down starts at the first item and Up at the last.
  const from = at === -1 && step === -1 ? 0 : at
  items[(from + step + items.length) % items.length]?.focus()
}

/** Where a right-click menu opens, measured from the corner of the element it
 *  opens in, the part scrolled out of view included. */
export interface MenuPoint {
  x: number
  y: number
}

/** The point of a press in the element that listens for it. */
export function menuPoint(event: React.MouseEvent<HTMLElement>): MenuPoint {
  const { clientX, clientY, currentTarget, target } = event
  const box = currentTarget.getBoundingClientRect()
  // The keyboard's menu key can report no place: open under what has focus.
  const focused =
    clientX === 0 && clientY === 0 && target instanceof Element
      ? target.getBoundingClientRect()
      : null
  return {
    x: (focused ? focused.left + 24 : clientX) - box.left + currentTarget.scrollLeft,
    y: (focused ? focused.bottom : clientY) - box.top + currentTarget.scrollTop
  }
}

/** The gap a right-click menu keeps from the edge it is moved away from. */
const MENU_EDGE_PX = 6

/**
 * How far to move a menu that opens at `point`, so that all of it can be seen:
 * inside its container, and inside the part of the page that is on screen. A
 * container taller than the window (the Dashboard) reaches past the edge, and
 * a menu held only to the container would open below it.
 *
 * `point` is measured from the container's own corner, scrolled or not. A menu
 * too big for the room keeps its top left corner in view.
 */
export function menuNudge(menu: HTMLElement, container: HTMLElement, point: MenuPoint): MenuPoint {
  const box = container.getBoundingClientRect()
  const page = container.closest('main')?.getBoundingClientRect() ?? box
  const along = (at: number, size: number, from: number, to: number): number => {
    const over = at + size + MENU_EDGE_PX - to
    return Math.min(0, Math.max(-over, from + MENU_EDGE_PX - at))
  }
  return {
    x: along(
      box.left - container.scrollLeft + point.x,
      menu.offsetWidth,
      Math.max(box.left, page.left),
      Math.min(box.left + container.clientWidth, page.right)
    ),
    y: along(
      box.top - container.scrollTop + point.y,
      menu.offsetHeight,
      Math.max(box.top, page.top),
      Math.min(box.top + container.clientHeight, page.bottom)
    )
  }
}
