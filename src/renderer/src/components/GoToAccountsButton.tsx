import { useTranslation } from 'react-i18next'
import { useUiStore } from '../stores/ui'

/** Opens Settings → Accounts, where signing in happens. `className` sets the
 *  size; the small one sits on a page's platform line. */
export default function GoToAccountsButton({
  className = 'px-[var(--space-2)] py-[var(--space-1)] text-xs'
}: {
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      onClick={() => useUiStore.getState().openSettings('accounts')}
      className={`${className} shrink-0 rounded-control text-[var(--text)] bg-[var(--control-fill)] hover:bg-[var(--control-fill-hover)] motion-safe:transition-colors`}
    >
      {t('common.goToAccounts')}
    </button>
  )
}
