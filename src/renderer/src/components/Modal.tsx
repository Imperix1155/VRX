import { useEffect, useRef, type ReactNode } from 'react'
import { rememberFocus } from '../utils/rememberFocus'

/** A press on the backdrop: on the dialog element, outside its own box. */
function onBackdrop(event: React.MouseEvent<HTMLDialogElement>): boolean {
  if (event.target !== event.currentTarget) return false
  const box = event.currentTarget.getBoundingClientRect()
  return !(
    event.clientX >= box.left &&
    event.clientX < box.right &&
    event.clientY >= box.top &&
    event.clientY < box.bottom
  )
}

/**
 * What every true modal does. It is the browser's own dialog, so Tab stays
 * inside and the window behind it stands still. What it looks like is up to
 * `Dialog` and `ConfirmDialog`, which mark their safe control, ✕ or Cancel, as
 * `data-dialog-start`: it has focus first.
 */
export default function Modal({
  title,
  busy,
  dismissible = true,
  alert = false,
  describedBy,
  onClose,
  look,
  className,
  children
}: {
  title: string
  /** A change is being sent: only its answer closes the dialog. */
  busy: boolean
  /** False keeps Escape and a stray press outside from closing it, as while
   *  typed changes would be lost; its own buttons still do. */
  dismissible?: boolean
  /** It asks about something that may be hard to undo. */
  alert?: boolean
  describedBy?: string
  onClose: () => void
  /** Classes for the panel: its width and its glass. */
  look: string
  /** Classes for what is in it, which scrolls when the window is too low. */
  className: string
  children: ReactNode
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const lastFocused = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const giveFocusBack = rememberFocus()
    dialog.current?.showModal()
    panel.current?.querySelector<HTMLElement>('[data-dialog-start]')?.focus()
    return giveFocusBack
  }, [])

  // A save turns controls off and a next step takes them away. Either would
  // drop focus to the page, whose keys must not work now: it goes to the
  // control used last, else to the safe one, else the panel keeps it.
  useEffect(() => {
    const start = panel.current?.querySelector<HTMLElement>('[data-dialog-start]')
    const next = [lastFocused.current, start].find(
      (control) => control && panel.current?.contains(control) && !control.matches(':disabled')
    )
    ;(next ?? panel.current)?.focus({ preventScroll: true })
  }, [busy, title])

  const holdsBack = busy || !dismissible
  // The pointer of a middle press that began outside: its release is
  // cancelled wherever it ends, or Linux pastes the selection into the field
  // that kept focus.
  const middlePress = useRef<number | null>(null)
  const closeOnClick = useRef(false)
  return (
    <dialog
      ref={dialog}
      role={alert ? 'alertdialog' : undefined}
      aria-label={title}
      aria-describedby={describedBy}
      aria-modal="true"
      aria-busy={busy}
      // The browser closes it on Escape, if it may, and says so.
      closedby={holdsBack ? 'none' : 'closerequest'}
      onClose={onClose}
      className={`glass glass-information fixed m-auto max-h-[calc(100vh-var(--space-6)*2)] max-w-[calc(100vw-var(--space-8))] flex-col overflow-hidden p-0 text-[var(--text)] open:flex ${alert ? 'backdrop:bg-[var(--scrim)]' : 'backdrop:bg-[var(--scrim-soft)]'} ${look}`}
      onKeyDown={(event) => event.stopPropagation()}
      onFocus={(event) => {
        const target: EventTarget = event.target
        if (target !== panel.current && target instanceof HTMLElement) lastFocused.current = target
      }}
      onPointerDown={(event) => {
        event.stopPropagation()
        middlePress.current = null
        closeOnClick.current = false
        if (!onBackdrop(event)) return
        // Cancelled either way: a press held back leaves focus in the field,
        // so typing goes on there, and one that closes leaves focus on the
        // button the dialog hands it back to. Only the main button closes.
        event.preventDefault()
        if (event.button === 1) middlePress.current = event.pointerId
        if (holdsBack || event.button !== 0) return
        // A tap closes on its click instead: once the dialog is gone, that
        // click would land on whatever was under the finger.
        if (event.pointerType === 'touch' || event.pointerType === 'pen') {
          closeOnClick.current = true
        } else onClose()
      }}
      onClick={() => {
        if (!closeOnClick.current) return
        closeOnClick.current = false
        onClose()
      }}
      onPointerUp={(event) => {
        // A middle release outside, or the release of a middle press that
        // began outside and ends over the panel, would paste the selection
        // (Linux) into the field that kept focus.
        if (event.target === event.currentTarget || event.pointerId === middlePress.current)
          event.preventDefault()
        middlePress.current = null
      }}
    >
      <div ref={panel} tabIndex={-1} className={`overflow-y-auto focus:outline-none ${className}`}>
        {children}
      </div>
    </dialog>
  )
}
