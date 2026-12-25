export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Scrolls just far enough to show `element` whole, without gliding for
 *  someone who asked for less motion. */
export function reveal(element: Element | null): void {
  element?.scrollIntoView({
    block: 'nearest',
    behavior: prefersReducedMotion() ? 'auto' : 'smooth'
  })
}
