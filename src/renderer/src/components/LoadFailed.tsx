import { useTranslation } from 'react-i18next'

/** Nothing could be loaded here: what failed, in words, and Retry beside it. */
export default function LoadFailed({
  message,
  onRetry
}: {
  /** Already translated. */
  message: string
  onRetry: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-[var(--space-3)]">
      <p className="text-sm text-[var(--error)]">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-control px-[var(--space-2)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--surface-hover)] motion-safe:transition-colors"
      >
        {t('dashboard.retry')}
      </button>
    </div>
  )
}
