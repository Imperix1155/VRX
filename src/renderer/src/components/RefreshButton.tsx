import { useTranslation } from 'react-i18next'
import Button from './Button'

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
    <Button
      look="quiet"
      size="small"
      onClick={busy ? undefined : onRefresh}
      aria-disabled={busy || undefined}
      disabled={disabled}
    >
      {t(busy ? 'common.refreshing' : 'common.refresh')}
    </Button>
  )
}
