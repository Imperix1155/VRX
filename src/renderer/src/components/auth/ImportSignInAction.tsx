import { useTranslation } from 'react-i18next'
import type { Platform } from '@shared/types'
import type { AuthFlow } from '../../hooks/useAuthFlow'

const KEYS: Record<Platform, { label: string; hint: string }> = {
  vrchat: { label: 'login.import.vrchat', hint: 'login.import.vrchatHint' },
  chilloutvr: { label: 'login.import.chilloutvr', hint: 'login.import.chilloutvrHint' }
}

/**
 * "Use my sign-in from this PC" (owner, 2026-10-20). Signing in with a password
 * stays the main way; this quieter outlined button sits under it in the same
 * place, at the same size, for both platforms. The press is the consent: main
 * only then reads VRCX or ChilloutVR/CVRX, read-only.
 */
export default function ImportSignInAction({
  platform,
  busy,
  onImport
}: {
  platform: Platform
  busy: AuthFlow['busy']
  onImport: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-[var(--space-1)]">
      <button
        type="button"
        // aria-disabled, not disabled: disabling the pressed button drops
        // keyboard focus to the page, and a failed attempt leaves it there.
        onClick={busy === null ? onImport : undefined}
        aria-disabled={busy !== null || undefined}
        className="self-start rounded-control border border-[var(--border)] px-[var(--space-3)] py-[var(--space-1)] text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] aria-disabled:opacity-50 motion-safe:transition-colors"
      >
        {t(busy === 'import' ? 'login.import.looking' : KEYS[platform].label)}
      </button>
      <p className="text-xs text-[var(--text-dim)]">{t(KEYS[platform].hint)}</p>
    </div>
  )
}
