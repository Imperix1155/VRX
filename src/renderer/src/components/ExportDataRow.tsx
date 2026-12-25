import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DataExportResult } from '@shared/ipc'
import { SETTINGS_BUTTON, SettingRow } from './SettingRow'

const EXPORT_FAILURE_KEYS = {
  'signed-out': 'settings.export.signedOut',
  'not-ready': 'settings.export.notReady',
  stale: 'settings.export.accountChanged',
  'save-failed': 'settings.export.failed',
  'rate-limited': 'settings.export.tooMany'
} as const

/**
 * Export friends, notes and favorites to a file (owner, 2026-11-11). Main
 * builds the file and owns the save dialog; this row only starts it and says
 * what happened. A cancelled dialog says nothing.
 */
export default function ExportDataRow(): React.JSX.Element {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const say = (result: DataExportResult): string => {
    if (!result.ok) {
      return result.reason === 'cancelled' ? '' : t(EXPORT_FAILURE_KEYS[result.reason])
    }
    const { friends, notes, favorites } = result
    const saved = t('settings.export.saved', { friends, notes, favorites })
    return result.gameFavoritesMissing ? `${saved} ${t('settings.export.noGameFavorites')}` : saved
  }
  const exportData = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setMessage('')
    setMessage(await window.vrx.exportData().then(say, () => t('settings.export.failed')))
    setBusy(false)
  }

  return (
    <SettingRow
      card
      label={t('settings.export.label')}
      description={t('settings.export.description')}
      more={
        <p role="status" className="mt-[var(--space-0-5)] text-xs text-[var(--text)] empty:hidden">
          {message}
        </p>
      }
    >
      <button
        type="button"
        onClick={() => void exportData()}
        aria-disabled={busy}
        className={SETTINGS_BUTTON}
      >
        {t('settings.export.button')}
      </button>
    </SettingRow>
  )
}
