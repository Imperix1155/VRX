import { useTranslation } from 'react-i18next'
import { useUiStore } from '../stores/ui'
import Button from './Button'

/** Opens Settings → Accounts, where signing in happens. The small one sits on
 *  a page's platform line. */
export default function GoToAccountsButton({
  size = 'small'
}: {
  size?: 'small' | 'large'
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Button
      look="strong"
      size={size}
      onClick={() => useUiStore.getState().openSettings('accounts')}
    >
      {t('common.goToAccounts')}
    </Button>
  )
}
