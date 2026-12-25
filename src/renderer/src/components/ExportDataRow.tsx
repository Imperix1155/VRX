import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SETTINGS_BUTTON, SettingRow } from './SettingRow'

const EXPORT_FAILURE_KEYS = {
  'signed-out': 'settings.export.signedOut',
  'not-ready': 'settings.export.notReady',
  stale: 'settings.export.accountChanged',
  'save-failed': 'settings.export.failed',
  'rate-limited': 'settings.export.tooMany'
} as const

type ExportOutcome =
  | { kind: 'saved'; friends: number; notes: number; favorites: number; noGameFavorites: boolean }
  | { kind: keyof typeof EXPORT_FAILURE_KEYS }

/**
 * Export friends, notes and favorites to a file (owner, 2026-11-11). Main
 * builds the file and owns the save dialog; this row only starts it and says
 * what happened. A cancelled dialog says nothing.
 */
export default function ExportDataRow(): React.JSX.Element {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<ExportOutcome | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  // A ref, not the state: several presses can land before the next render.
  const running = useRef(false)
  const exportData = (): void => {
    if (running.current) return
    const exporting = window.vrx?.exportData?.()
    if (!exporting) {
      setOutcome({ kind: 'save-failed' })
      return
    }
    running.current = true
    setBusy(true)
    setOutcome(null)
    void exporting
      .then(
        (result): ExportOutcome | null => {
          if (result.ok) {
            const { friends, notes, favorites } = result
            return {
              kind: 'saved',
              friends,
              notes,
              favorites,
              noGameFavorites: result.gameFavoritesMissing === true
            }
          }
          return result.reason === 'cancelled' ? null : { kind: result.reason }
        },
        (): ExportOutcome => ({ kind: 'save-failed' })
      )
      .then((next) => {
        running.current = false
        if (!mounted.current) return
        setBusy(false)
        setOutcome(next)
      })
  }
  const message =
    outcome === null
      ? ''
      : outcome.kind === 'saved'
        ? [
            t('settings.export.saved', {
              friends: outcome.friends,
              notes: outcome.notes,
              favorites: outcome.favorites
            }),
            ...(outcome.noGameFavorites ? [t('settings.export.noGameFavorites')] : [])
          ].join(' ')
        : t(EXPORT_FAILURE_KEYS[outcome.kind])
  return (
    <SettingRow
      card
      label={t('settings.export.label')}
      description={t('settings.export.description')}
      more={
        <p
          role="status"
          data-export-result={outcome?.kind ?? ''}
          className="mt-[var(--space-0-5)] text-xs text-[var(--text)] empty:hidden"
        >
          {message}
        </p>
      }
    >
      <button type="button" onClick={exportData} aria-disabled={busy} className={SETTINGS_BUTTON}>
        {t('settings.export.button')}
      </button>
    </SettingRow>
  )
}
