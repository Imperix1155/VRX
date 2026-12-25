import { useTranslation } from 'react-i18next'

/** The ✕ of dialogs, sheets and friend details. It has focus first. */
export default function CloseButton({
  onClose,
  disabled,
  className = ''
}: {
  onClose: () => void
  disabled?: boolean
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      data-focus-first=""
      type="button"
      disabled={disabled}
      aria-label={t('drawer.close')}
      onClick={onClose}
      className={`grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[9px] text-base leading-none text-[var(--text-dim)] hover:bg-[var(--surface-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] disabled:opacity-50 motion-safe:transition-colors ${className}`}
    >
      <span aria-hidden="true">✕</span>
    </button>
  )
}
