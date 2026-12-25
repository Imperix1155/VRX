import { useEffect, useEffectEvent, type ReactNode } from 'react'
import CloseButton from './CloseButton'
import Modal from './Modal'

/** A modal with a title and ✕, for linked friends, Edit profile, History and lists. */
export default function Dialog({
  title,
  busy = false,
  dismissible,
  onClose,
  children
}: {
  title: string
  busy?: boolean
  /** False while typed changes would be lost; ✕ and the dialog's own Cancel still close it. */
  dismissible?: boolean
  onClose: () => void
  children: ReactNode
}): React.JSX.Element {
  const leave = useEffectEvent(onClose)
  useEffect(() => window.vrx.onIdentityBoundary(() => leave()), [])
  return (
    <Modal
      title={title}
      busy={busy}
      dismissible={dismissible}
      onClose={onClose}
      look="glass-frosted w-[440px]"
      className="p-[calc(var(--space-4)+var(--space-1))]"
    >
      <div className="mb-[var(--space-2)] flex items-start justify-between gap-[var(--space-3)]">
        <h2 className="text-[18px] font-bold">{title}</h2>
        <CloseButton onClose={onClose} disabled={busy} />
      </div>
      {children}
    </Modal>
  )
}
