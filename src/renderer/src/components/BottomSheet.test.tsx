// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { specifiedInlineStyle } from '../test-utils/specifiedInlineStyle'
import BottomSheet from './BottomSheet'

const COLLAPSED_HEIGHT = 360
const onClose = vi.fn()

function Counter(): React.JSX.Element {
  const [presses, setPresses] = useState(0)
  return <button onClick={() => setPresses(presses + 1)}>Pressed {presses}</button>
}

const page = (item: string | null): React.JSX.Element => (
  <>
    <button data-sheet-opener="">Card</button>
    <p>Page</p>
    <BottomSheet item={item} itemKey={String} label={(name) => `About ${name}`} onClose={onClose}>
      {(name, expanded) => (
        <>
          <p>
            {name} {expanded ? 'in full' : 'in short'}
          </p>
          <Counter />
        </>
      )}
    </BottomSheet>
  </>
)

/** Also while it slides out, hidden from a screen reader. */
const sheet = (): HTMLElement => screen.getByRole('dialog', { hidden: true })
const bar = (): HTMLElement => screen.getByRole('button', { name: /show (more|less)/i })
const isExpanded = (): boolean => bar().getAttribute('aria-expanded') === 'true'
const scroller = (): HTMLElement => sheet().querySelector<HTMLElement>('.overflow-y-auto')!

beforeEach(() => {
  onClose.mockClear()
  // jsdom lays nothing out: this is what the sheet measures.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    return new DOMRect(0, 0, 0, 'sheetExpanded' in this.dataset ? 600 : COLLAPSED_HEIGHT)
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('the sheet', () => {
  it('shows nothing until the first item, then keeps it while it slides out', () => {
    const { rerender } = render(page(null))
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull()
    rerender(page('World A'))
    expect(screen.getByRole('dialog', { name: 'About World A' })).toBe(sheet())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    rerender(page(null))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sheet().textContent).toContain('World A in short')
  })

  it('starts afresh every time it opens', () => {
    const { rerender } = render(page('World A'))
    fireEvent.click(bar())
    fireEvent.click(screen.getByRole('button', { name: 'Pressed 0' }))
    scroller().scrollTop = 240
    rerender(page(null))
    expect(sheet().textContent).toContain('World A in full')
    rerender(page('World A'))
    expect(isExpanded()).toBe(false)
    expect(screen.getByRole('button', { name: 'Pressed 0' })).toBeTruthy()
    expect(scroller().scrollTop).toBe(0)
  })

  it('shows another item in place, from its top and at the same size', () => {
    const { rerender } = render(page('World A'))
    const panel = sheet()
    fireEvent.click(bar())
    scroller().scrollTop = 240
    rerender(page('World B'))
    expect(screen.getByRole('dialog', { name: 'About World B' })).toBe(panel)
    expect(isExpanded()).toBe(true)
    expect(scroller().scrollTop).toBe(0)
  })

  it('stays open for a press on a card that opens one', () => {
    render(page('World A'))
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Card' }))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.pointerDown(screen.getByText('Page'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('its grab bar', () => {
  beforeEach(() => {
    render(page('World A'))
  })

  const press = (y: number): boolean =>
    fireEvent.pointerDown(bar(), { pointerId: 1, button: 0, clientY: y })
  const move = (y: number): boolean => fireEvent.pointerMove(bar(), { pointerId: 1, clientY: y })
  /** The browser sends a click after every release, a drag's too. */
  const release = (y: number): void => {
    fireEvent.pointerUp(bar(), { pointerId: 1, clientY: y })
    fireEvent.click(bar())
  }

  it('toggles on a press and moves with the arrow keys', () => {
    expect(bar().getAttribute('aria-label')).toBe('Show more')
    expect(sheet().style.minHeight).toBe('360px')
    expect(sheet().style.maxHeight).toBe('34vh')
    press(10)
    release(11)
    expect(isExpanded()).toBe(true)
    expect(bar().getAttribute('aria-label')).toBe('Show less')
    expect(sheet().style.minHeight).toBe(specifiedInlineStyle('minHeight', 'calc(100vh - 64px)'))
    fireEvent.click(bar())
    expect(isExpanded()).toBe(false)
    fireEvent.keyDown(bar(), { key: 'ArrowUp' })
    expect(isExpanded()).toBe(true)
    fireEvent.keyDown(bar(), { key: 'ArrowDown' })
    expect(isExpanded()).toBe(false)
  })

  it('follows the pointer, and stays expanded or collapsed where it is let go', () => {
    press(300)
    move(200)
    expect(sheet().style.minHeight).toBe(`${COLLAPSED_HEIGHT + 100}px`)
    expect(sheet().style.transition).toBe('none')
    release(200)
    expect(isExpanded()).toBe(true)
    expect(sheet().style.transition).toBe('')
    press(100)
    move(300)
    release(300)
    expect(isExpanded()).toBe(false)
  })

  it('snaps back after a short slow drag, and changes after a short quick one', () => {
    let now = 1_000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    press(300)
    now += 400
    move(270)
    // Held still before letting go, so it is no flick.
    now += 300
    release(270)
    expect(isExpanded()).toBe(false)
    press(300)
    now += 16
    move(285)
    now += 16
    release(270)
    expect(isExpanded()).toBe(true)
  })

  it('closes the sheet when it is pulled down', () => {
    press(300)
    move(400)
    // Below its collapsed height it slides instead of shrinking.
    expect(sheet().style.minHeight).toBe(`${COLLAPSED_HEIGHT}px`)
    expect(sheet().style.translate).toBe(specifiedInlineStyle('translate', '0 100px'))
    release(400)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(isExpanded()).toBe(false)
  })

  it('changes nothing when the drag is cancelled', () => {
    press(300)
    move(100)
    fireEvent.pointerCancel(bar(), { pointerId: 1, clientY: 100 })
    expect(isExpanded()).toBe(false)
    expect(sheet().style.minHeight).toBe('360px')
    expect(onClose).not.toHaveBeenCalled()
  })
})
