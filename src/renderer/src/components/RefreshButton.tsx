import { useTranslation } from 'react-i18next'

/**
 * A page's Refresh. Pressed, it stays focusable while it runs (aria-disabled),
 * so keyboard focus does not fall to the page; with nothing to refresh it is off.
 */
export default function RefreshButton({
  busy,
  disabled = false,
  onRefresh
}: {
  busy: boolean
  disabled?: boolean
  onRefresh: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      onClick={busy ? undefined : onRefresh}
      aria-disabled={busy || undefined}
      disabled={disabled}
      className="shrink-0 rounded-control px-[var(--space-3)] py-[var(--space-2)] text-sm text-[var(--text)] bg-[var(--control-fill)] hover:bg-[var(--control-fill-hover)] disabled:cursor-default disabled:opacity-60 aria-disabled:cursor-default aria-disabled:opacity-60 motion-safe:transition-colors"
    >
      {t(busy ? 'common.refreshing' : 'common.refresh')}
    </button>
  )
}
