// @vitest-environment jsdom
/** The frame of every modal, and the ✕ that `Dialog` adds. That Tab stays
 *  inside and the window behind stands still is the browser's own work: the
 *  end-to-end smoke test looks at it in the real app. */
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../i18n'
import { render } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import Dialog from './Dialog'

const onClose = vi.fn()
const dialog = ({
  title = 'Identities',
  children = <textarea aria-label="Note" />,
  ...rest
}: Partial<React.ComponentProps<typeof Dialog>> = {}): React.JSX.Element => (
  <Dialog title={title} onClose={onClose} {...rest}>
    {children}
  </Dialog>
)
const box = (): HTMLElement => screen.getByRole('dialog')
const close = (): HTMLElement => screen.getByRole('button', { name: 'Close' })
const note = (): HTMLElement => screen.getByRole('textbox', { name: 'Note' })

beforeEach(() => {
  onClose.mockClear()
})
afterEach(cleanup)

it('opens as the browser’s own dialog with focus on ✕, and gives focus back', () => {
  const page = (open: boolean): React.JSX.Element => (
    <>
      <button>Open</button>
      {open && dialog()}
    </>
  )
  const view = render(page(false))
  const opener = screen.getByRole('button', { name: 'Open' })
  opener.focus()
  view.rerender(page(true))
  expect(box().hasAttribute('open')).toBe(true)
  expect(box().getAttribute('aria-label')).toBe('Identities')
  expect(document.activeElement).toBe(close())
  fireEvent.click(close())
  expect(onClose).toHaveBeenCalledOnce()
  view.rerender(page(false))
  expect(document.activeElement).toBe(opener)
})

it('closes when the browser closes it, as on Escape', () => {
  render(dialog())
  expect(box().getAttribute('closedby')).toBe('closerequest')
  fireEvent(box(), new Event('close'))
  expect(onClose).toHaveBeenCalledOnce()
})

it('keeps its keys and presses from the drawer or sheet behind it', () => {
  const behind = vi.fn()
  document.addEventListener('keydown', behind)
  document.addEventListener('pointerdown', behind)
  render(dialog())
  fireEvent.keyDown(note(), { key: '/' })
  fireEvent.pointerDown(note())
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.pointerDown(box())
  expect(onClose).toHaveBeenCalledOnce()
  document.removeEventListener('keydown', behind)
  document.removeEventListener('pointerdown', behind)
  expect(behind).not.toHaveBeenCalled()
})

it('closes only on a main-button press outside its own box, and a middle press pastes nothing', () => {
  render(dialog())
  vi.spyOn(box(), 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 100, y: 100, width: 300, height: 200 })
  )
  const outside = { clientX: 20, clientY: 20 }
  for (const inside of [
    { clientX: 100, clientY: 100 },
    { clientX: 399, clientY: 299 }
  ])
    expect(fireEvent.pointerDown(box(), { button: 0, ...inside })).toBe(true)
  // A middle press outside keeps focus where it is and doesn't close it, and
  // its release is cancelled so Linux doesn't paste the selection there.
  expect(fireEvent.pointerDown(box(), { button: 1, ...outside })).toBe(false)
  expect(fireEvent.pointerUp(box(), { button: 1, ...outside })).toBe(false)
  // So is the release of one that began outside and ends over the panel.
  expect(fireEvent.pointerDown(box(), { button: 1, pointerId: 1, ...outside })).toBe(false)
  expect(fireEvent.pointerUp(note(), { button: 1, pointerId: 1 })).toBe(false)
  // A middle press inside, such as on a field to paste into it, stays the user's.
  expect(fireEvent.pointerDown(note(), { button: 1, pointerId: 1 })).toBe(true)
  expect(fireEvent.pointerUp(note(), { button: 1, pointerId: 1 })).toBe(true)
  expect(onClose).not.toHaveBeenCalled()
  for (const press of [outside, { clientX: 400, clientY: 200 }, { clientX: 200, clientY: 300 }]) {
    onClose.mockClear()
    // Cancelled, so focus lands on the opener instead of moving to what was
    // under the pointer.
    expect(fireEvent.pointerDown(box(), { button: 0, ...press })).toBe(false)
    expect(onClose).toHaveBeenCalledOnce()
  }
})

it.each(['touch', 'pen'])('closes on a %s tap’s click, which would else land behind it', (kind) => {
  render(dialog())
  expect(fireEvent.pointerDown(box(), { button: 0, pointerType: kind })).toBe(false)
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.click(box())
  expect(onClose).toHaveBeenCalledOnce()
  // A click that was no tap outside (a drag that ended there) closes nothing.
  fireEvent.click(box())
  fireEvent.pointerDown(note(), { pointerType: kind })
  fireEvent.click(box())
  expect(onClose).toHaveBeenCalledOnce()
})

it.each([{ busy: true }, { dismissible: false }])(
  'holds back Escape and a press outside, which leaves focus where it is: %o',
  (state) => {
    render(dialog(state))
    expect(box().getAttribute('closedby')).toBe('none')
    expect(fireEvent.pointerDown(box())).toBe(false)
    fireEvent.pointerDown(box(), { pointerType: 'touch' })
    fireEvent.click(box())
    expect(onClose).not.toHaveBeenCalled()
    // ✕ would still give up typed changes, but not a change that is being sent.
    fireEvent.click(close())
    expect(onClose).toHaveBeenCalledTimes(state.busy ? 0 : 1)
  }
)

it('keeps focus inside when a step takes the control that had it away', () => {
  const view = render(dialog({ children: <button>Link an account</button> }))
  screen.getByRole('button', { name: 'Link an account' }).focus()
  view.rerender(dialog({ title: 'Link an account' }))
  expect(document.activeElement).toBe(close())
  // Focus that is still inside is left where the user put it.
  note().focus()
  view.rerender(dialog({ title: 'Link these accounts?' }))
  expect(document.activeElement).toBe(note())
})

it('holds focus itself while a save turns every control off, then gives it back', () => {
  const save = (busy: boolean): React.JSX.Element =>
    dialog({ busy, children: <button disabled={busy}>Save</button> })
  const view = render(save(false))
  const button = screen.getByRole('button', { name: 'Save' })
  button.focus()
  // Chromium drops focus from a control once it is turned off; jsdom keeps it.
  const dropped = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(document.body)
  view.rerender(save(true))
  dropped.mockRestore()
  expect(document.activeElement).toBe(box().firstElementChild)
  view.rerender(save(false))
  expect(document.activeElement).toBe(button)
})

it('closes when an account changes', () => {
  let accountChanges!: () => void
  window.vrx = stubBridge({
    onIdentityBoundary: (run: () => void) => {
      accountChanges = run
      return () => undefined
    }
  })
  render(dialog({ busy: true }))
  act(() => accountChanges())
  expect(onClose).toHaveBeenCalledOnce()
})
