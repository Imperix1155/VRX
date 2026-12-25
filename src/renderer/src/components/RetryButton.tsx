import { useTranslation } from 'react-i18next'

/** The small button beside a line that says what failed. */
export default function RetryButton({ onRetry }: { onRetry: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      onClick={onRetry}
      className="shrink-0 rounded-control px-[var(--space-2)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--surface-hover)] motion-safe:transition-colors"
    >
      {t('common.retry')}
    </button>
  )
}
