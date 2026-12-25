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
export function menuNudge(
  menu: HTMLElement,
  container: HTMLElement,
  point: { x: number; y: number }
): { x: number; y: number } {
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
