/**
 * Moving saved history (owner, 2026-11-15), inside the Activity page's Kept
 * dialog: bring VRCX's history in, save a backup, restore one. Main does the
 * work and owns the file dialogs; these buttons only start it and say what
 * happened. A cancelled dialog says nothing.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  HistoryBackupResult,
  HistoryRestoreResult,
  VrcxHistoryImportResult
} from '@shared/historyTransfer'
import { useQuestionFocus } from '../hooks/useQuestionFocus'
import Button from './Button'

type Action = 'import' | 'backup' | 'restore'

const IMPORT_FAILURE_KEYS = {
  off: 'activity.transfer.off',
  'signed-out': 'activity.transfer.importSignedOut',
  busy: 'activity.transfer.importBusy',
  'not-found': 'activity.transfer.importNotFound',
  'no-history': 'activity.transfer.importNoHistory',
  failed: 'activity.transfer.importFailed',
  'rate-limited': 'activity.transfer.tooMany'
} as const satisfies Record<Extract<VrcxHistoryImportResult, { ok: false }>['reason'], string>

const BACKUP_FAILURE_KEYS = {
  off: 'activity.transfer.off',
  failed: 'activity.transfer.backupFailed',
  'rate-limited': 'activity.transfer.tooMany'
} as const satisfies Record<
  Exclude<Extract<HistoryBackupResult, { ok: false }>['reason'], 'cancelled'>,
  string
>

const RESTORE_FAILURE_KEYS = {
  off: 'activity.transfer.off',
  'not-a-backup': 'activity.transfer.restoreNotBackup',
  newer: 'activity.transfer.restoreNewer',
  failed: 'activity.transfer.restoreFailed',
  'rate-limited': 'activity.transfer.tooMany'
} as const satisfies Record<
  Exclude<Extract<HistoryRestoreResult, { ok: false }>['reason'], 'cancelled'>,
  string
>

const WORKING_KEYS = {
  import: 'activity.transfer.working.import',
  backup: 'activity.transfer.working.backup',
  restore: 'activity.transfer.working.restore'
} as const satisfies Record<Action, string>

export default function HistoryTransfer({
  saving
}: {
  /** False while activity is kept only until VRX closes: nothing to move. */
  saving: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<Action | null>(null)
  const [asking, setAsking] = useState(false)
  const { askRef, cancelRef } = useQuestionFocus(asking)
  const [message, setMessage] = useState('')
  const disabled = !saving || busy !== null

  /** One at a time. `work` answers with what to say. */
  const run = async (
    action: Action,
    work: () => Promise<string>,
    failed: string
  ): Promise<void> => {
    if (disabled) return
    setAsking(false)
    setBusy(action)
    setMessage(await work().catch(() => failed))
    setBusy(null)
  }
  const importVrcx = (): Promise<void> =>
    run(
      'import',
      async () => {
        const result = await window.vrx.importVrcxHistory()
        if (!result.ok) return t(IMPORT_FAILURE_KEYS[result.reason])
        const { friendsSince, names, visits } = result
        const lines = [
          friendsSince + names + visits === 0
            ? t('activity.transfer.importedNothing')
            : t('activity.transfer.imported', { visits, friends: friendsSince, names })
        ]
        if (result.olderSkipped) lines.push(t('activity.transfer.importedOlder'))
        if (result.otherAccountSkipped) lines.push(t('activity.transfer.importedOtherAccount'))
        return lines.join('\n')
      },
      t('activity.transfer.importFailed')
    )
  const backUp = (): Promise<void> =>
    run(
      'backup',
      async () => {
        const result = await window.vrx.backupHistory()
        if (result.ok) return t('activity.transfer.backedUp')
        return result.reason === 'cancelled' ? '' : t(BACKUP_FAILURE_KEYS[result.reason])
      },
      t('activity.transfer.backupFailed')
    )
  const restore = (): Promise<void> =>
    run(
      'restore',
      async () => {
        const result = await window.vrx.restoreHistory()
        if (result.ok) return t('activity.transfer.restored')
        return result.reason === 'cancelled' ? '' : t(RESTORE_FAILURE_KEYS[result.reason])
      },
      t('activity.transfer.restoreFailed')
    )

  const status =
    busy !== null ? t(WORKING_KEYS[busy]) : !saving ? t('activity.transfer.off') : message

  return (
    <section
      aria-label={t('activity.transfer.heading')}
      className="mt-[var(--space-3)] border-t border-[var(--border)] pt-[var(--space-3)]"
    >
      <h3 className="text-[12px] font-semibold text-[var(--text)]">
        {t('activity.transfer.heading')}
      </h3>
      <p className="mt-[var(--space-0-5)] text-[12px] text-[var(--text-dim)]">
        {t('activity.transfer.hint')}
      </p>
      {asking ? (
        <div
          role="group"
          aria-label={t('activity.transfer.restoreAsk')}
          className="mt-[var(--space-2)]"
        >
          <p className="text-[12px] text-[var(--text)]">{t('activity.transfer.restoreAsk')}</p>
          <div className="mt-[var(--space-2)] flex flex-wrap gap-[var(--space-2)]">
            <Button ref={cancelRef} size="small" onClick={() => setAsking(false)}>
              {t('common.cancel')}
            </Button>
            <Button size="small" className="font-semibold" onClick={() => void restore()}>
              {t('activity.transfer.restoreConfirm')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-[var(--space-2)] flex flex-wrap gap-[var(--space-2)]">
          <Button size="small" aria-disabled={disabled} onClick={() => void importVrcx()}>
            {t('activity.transfer.importVrcx')}
          </Button>
          <Button size="small" aria-disabled={disabled} onClick={() => void backUp()}>
            {t('activity.transfer.backup')}
          </Button>
          <Button
            ref={askRef}
            size="small"
            aria-disabled={disabled}
            onClick={() => {
              if (disabled) return
              setMessage('')
              setAsking(true)
            }}
          >
            {t('activity.transfer.restore')}
          </Button>
        </div>
      )}
      <p
        role="status"
        className="mt-[var(--space-2)] whitespace-pre-line text-[12px] text-[var(--text)] empty:hidden"
      >
        {status}
      </p>
    </section>
  )
}
