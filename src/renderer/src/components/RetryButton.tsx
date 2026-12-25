import { useTranslation } from 'react-i18next'
import Button from './Button'

/** The small button beside a line that says what failed. */
export default function RetryButton({ onRetry }: { onRetry: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Button look="plain" size="small" onClick={onRetry}>
      {t('common.retry')}
    </Button>
  )
}
