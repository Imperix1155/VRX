import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Platform } from '@shared/types'
import Modal from './Modal'
import PlatformPill from './PlatformPill'

/**
 * The small modal that asks before a Join, Unfriend, Block or Unblock. Its
 * buttons use `aria-disabled` while they are held: one that turned itself off
 * would drop keyboard focus.
 */
export default function ConfirmDialog({
  title,
  platform,
  pill,
  alert,
  describedBy,
  busy,
  action,
  footnote,
  onCancel,
  children
}: {
  title: string
  platform: Platform
  /** Under the platform's name. */
  pill?: ReactNode
  alert?: boolean
  describedBy?: string
  /** The answer is being sent; until main has replied, nothing closes the dialog. */
  busy: boolean
  /** The button that goes ahead. */
  action: ReactNode
  footnote?: ReactNode
  onCancel: () => void
  children: ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Modal
      title={title}
      alert={alert}
      describedBy={describedBy}
      busy={busy}
      onClose={onCancel}
      look="glass-frosted-heavy w-[400px]"
      className="flex flex-col gap-[var(--space-3)] p-[var(--space-6)]"
    >
      <div className="flex items-start justify-between gap-[var(--space-3)]">
        <h2 className="min-w-0 break-words text-base font-semibold">{title}</h2>
        <div className="flex shrink-0 flex-col items-end gap-[var(--space-1)]">
          <PlatformPill platform={platform} />
          {pill}
        </div>
      </div>
      {children}
      <div className="mt-[var(--space-1)] flex flex-wrap items-center justify-end gap-[var(--space-2)]">
        <button
          data-dialog-start=""
          type="button"
          aria-disabled={busy || undefined}
          onClick={busy ? undefined : onCancel}
          className="rounded-control border border-[var(--border)] bg-[var(--control-fill)] px-[var(--space-4)] py-[var(--space-2)] text-sm font-medium text-[var(--text)] hover:bg-[var(--control-fill-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-colors aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-[var(--control-fill)]"
        >
          {t('common.cancel')}
        </button>
        {action}
      </div>
      {footnote}
    </Modal>
  )
}
