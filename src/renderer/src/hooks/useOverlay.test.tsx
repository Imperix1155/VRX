// @vitest-environment jsdom
import { useRef } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import Modal from '../components/Modal'
import { useOverlay } from './useOverlay'

/** An overlay with one control in it, which stays while it is closed, as ✕
 *  does, and maybe another overlay. */
function Panel({
  name,
  open = true,
  onClose,
  children,
  ...options
}: {
  name: string
  open?: boolean
  onClose: () => void
  children?: React.ReactNode
} & Pick<
  Parameters<typeof useOverlay>[0],
  'item' | 'switches' | 'closesOnWindowBlur'
>): React.JSX.Element {
  const panel = useRef<HTMLDivElement>(null)
  useOverlay({ open, panel, onClose, ...options })
  return (
    <div ref={panel}>
      <button data-focus-first="">In {name}</button>
      {children}
    </div>
  )
}

function Mode({ on, onClose }: { on: boolean; onClose: () => void }): null {
  useOverlay({ open: on, panel: null, onClose })
  return null
}

const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const escape = (target: Element | Document = document): boolean =>
  fireEvent.keyDown(target, { key: 'Escape' })

afterEach(cleanup)

it('closes only the newest on Escape, wherever focus is', () => {
  const outer = vi.fn()
  const inner = vi.fn()
  const page = (innerOpen: boolean): React.JSX.Element => (
    <>
      <button>Page</button>
      <Panel name="sheet" onClose={outer}>
        <Panel name="menu" open={innerOpen} onClose={inner} />
      </Panel>
    </>
  )
  const { rerender } = render(page(false))
  rerender(page(true))
  button('Page').focus()
  escape(button('Page'))
  expect(inner).toHaveBeenCalledTimes(1)
  expect(outer).not.toHaveBeenCalled()

  rerender(page(false))
  // Handled: a search field in it, say, does not empty itself as well.
  expect(escape()).toBe(false)
  expect(outer).toHaveBeenCalledTimes(1)
  expect(inner).toHaveBeenCalledTimes(1)
})

it('leaves an Escape alone that something else has used', () => {
  const onClose = vi.fn()
  render(
    <Panel name="sheet" onClose={onClose}>
      <input onKeyDown={(event) => event.preventDefault()} />
    </Panel>
  )
  escape(screen.getByRole('textbox'))
  expect(onClose).not.toHaveBeenCalled()
})

it('closes on a press outside, but not on one that shows another item in it', () => {
  const onClose = vi.fn()
  render(
    <>
      <p>Page</p>
      <div data-row="">
        <button>Amy</button>
        <button data-join-pill="">Join Amy</button>
      </div>
      <Panel name="details" switches="[data-row]" onClose={onClose} />
    </>
  )
  fireEvent.pointerDown(button('In details'))
  fireEvent.pointerDown(button('Amy'))
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.pointerDown(button('Join Amy'))
  expect(onClose).toHaveBeenCalledTimes(1)
  fireEvent.pointerDown(screen.getByText('Page'))
  expect(onClose).toHaveBeenCalledTimes(2)
})

it('closes when one opens beside it, and closes what is open inside it', () => {
  const details = vi.fn()
  const bell = vi.fn()
  const menu = vi.fn()
  const page = (open: { details: boolean; bell: boolean; menu: boolean }): React.JSX.Element => (
    <>
      <Panel name="details" open={open.details} onClose={details}>
        <Panel name="bell" open={open.bell} onClose={bell} />
      </Panel>
      <Panel name="menu" open={open.menu} onClose={menu} />
    </>
  )
  const { rerender } = render(page({ details: true, bell: false, menu: false }))
  rerender(page({ details: true, bell: true, menu: false }))
  expect(details).not.toHaveBeenCalled()
  rerender(page({ details: true, bell: true, menu: true }))
  expect(details).toHaveBeenCalledTimes(1)
  expect(bell).toHaveBeenCalledTimes(1)
  expect(menu).not.toHaveBeenCalled()

  rerender(page({ details: true, bell: true, menu: false }))
  rerender(page({ details: false, bell: true, menu: false }))
  expect(bell).toHaveBeenCalledTimes(2)
})

it('closes a dialog that is open inside it', async () => {
  const answer = vi.fn()
  const page = (open: boolean): React.JSX.Element => (
    <Panel name="details" open={open} onClose={vi.fn()}>
      <Modal title="Unfriend Amy?" busy onClose={answer} look="" className="">
        Sure?
      </Modal>
    </Panel>
  )
  const { rerender } = render(page(true))
  await Promise.resolve()
  expect(answer).not.toHaveBeenCalled()
  rerender(page(false))
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(() => expect(answer).toHaveBeenCalledTimes(1))
})

it('closes what is open when a mode of the whole page starts, which only Escape ends', () => {
  const stop = vi.fn()
  const closeSheet = vi.fn()
  const page = (on: boolean, sheet: boolean): React.JSX.Element => (
    <>
      <Panel name="sheet" open={sheet} onClose={closeSheet} />
      <Mode on={on} onClose={stop} />
    </>
  )
  const { rerender } = render(page(false, true))
  rerender(page(true, true))
  expect(closeSheet).toHaveBeenCalledTimes(1)
  rerender(page(true, false))
  fireEvent.pointerDown(document.body)
  rerender(page(true, true))
  expect(stop).not.toHaveBeenCalled()
  escape()
  expect(stop).not.toHaveBeenCalled()
  rerender(page(true, false))
  escape()
  expect(stop).toHaveBeenCalledTimes(1)
})

it('closes with the window’s focus only when asked to', () => {
  const details = vi.fn()
  const menu = vi.fn()
  const page = (open: boolean): React.JSX.Element => (
    <Panel name="details" onClose={details}>
      <Panel name="menu" open={open} closesOnWindowBlur onClose={menu} />
    </Panel>
  )
  const { rerender } = render(page(false))
  rerender(page(true))
  fireEvent.blur(window)
  expect(menu).toHaveBeenCalledTimes(1)
  expect(details).not.toHaveBeenCalled()
})

it('hears nothing more once it is closed', () => {
  const onClose = vi.fn()
  const page = (open: boolean): React.JSX.Element => (
    <Panel name="menu" open={open} closesOnWindowBlur onClose={onClose} />
  )
  const { rerender } = render(page(true))
  rerender(page(false))
  fireEvent.pointerDown(document.body)
  fireEvent.blur(window)
  escape()
  expect(onClose).not.toHaveBeenCalled()
})

it('takes keyboard focus and gives it back to what opened it', () => {
  const page = (open: boolean): React.JSX.Element => (
    <>
      <button>Card</button>
      <button>Elsewhere</button>
      <Panel name="sheet" open={open} onClose={vi.fn()} />
    </>
  )
  const { rerender } = render(page(false))
  button('Card').focus()
  rerender(page(true))
  expect(document.activeElement).toBe(button('In sheet'))
  rerender(page(false))
  expect(document.activeElement).toBe(button('Card'))

  // Focus that has moved on stays where it is.
  rerender(page(true))
  button('Elsewhere').focus()
  rerender(page(false))
  expect(document.activeElement).toBe(button('Elsewhere'))
})

it('gives focus back to what opened the last item, and leaves it alone meanwhile', () => {
  const page = (item: string | null): React.JSX.Element => (
    <>
      <button>Amy</button>
      <button>Bea</button>
      <Panel name="details" open={item !== null} item={item ?? ''} onClose={vi.fn()} />
    </>
  )
  const { rerender } = render(page(null))
  button('Amy').focus()
  rerender(page('amy'))
  button('Bea').focus()
  rerender(page('bea'))
  expect(document.activeElement).toBe(button('Bea'))
  // Moving to another item from inside keeps what is remembered.
  button('In details').focus()
  rerender(page('bea on ChilloutVR'))
  rerender(page(null))
  expect(document.activeElement).toBe(button('Bea'))
})

it('counts focus on the page itself as none, and gives it back', () => {
  const page = (open: boolean): React.JSX.Element => (
    <main tabIndex={-1}>
      <button>Card</button>
      <Panel name="sheet" open={open} onClose={vi.fn()} />
    </main>
  )
  const { rerender } = render(page(false))
  button('Card').focus()
  rerender(page(true))
  screen.getByRole('main').focus()
  rerender(page(false))
  expect(document.activeElement).toBe(button('Card'))
})
