/** Arrow keys in an open menu: focus the next item (1) or the one before (-1),
 *  going round at either end. */
export function stepMenuFocus(menu: HTMLElement | null, step: 1 | -1): void {
  const items = [...(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]
  const current = items.findIndex((item) => item === document.activeElement)
  // Nothing focused yet: Down starts at the first item, Up at the last.
  const from = current === -1 && step === -1 ? 0 : current
  items[(from + step + items.length) % items.length]?.focus()
}
