import { useTranslation } from 'react-i18next'
import Wordmark from './Wordmark'

/** Minimal cold-start surface shown while settings/auth checks settle. */
export default function BootSplash(): React.JSX.Element {
  const { t } = useTranslation()

  return (
    <div className="grid min-h-screen place-items-center p-[var(--space-6)]">
      <div className="glass glass-information px-[var(--space-8)] py-[var(--space-6)] text-center">
        <Wordmark className="inline-flex text-4xl" />
        <p
          role="status"
          className="mt-[var(--space-3)] text-sm text-[var(--text-dim)] motion-safe:animate-pulse"
        >
          {t('common.connecting')}
        </p>
      </div>
    </div>
  )
}
