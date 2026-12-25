import { useEffect, useEffectEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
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
  const { t } = useTranslation()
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
        <button
          data-dialog-start=""
          type="button"
          disabled={busy}
          aria-label={t('drawer.close')}
          onClick={onClose}
          className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[9px] text-base leading-none text-[var(--text-dim)] hover:bg-[var(--surface-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] disabled:opacity-50 motion-safe:transition-colors"
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>
      {children}
    </Modal>
  )
}
