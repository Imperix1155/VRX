import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Platform } from '@shared/types'
import Button from './Button'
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
        <Button
          data-focus-first=""
          size="large"
          aria-disabled={busy || undefined}
          onClick={busy ? undefined : onCancel}
        >
          {t('common.cancel')}
        </Button>
        {action}
      </div>
      {footnote}
    </Modal>
  )
}
