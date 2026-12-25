/**
 * Settings → Accounts → Back up automatically (owner, 2026-11-25). Off until
 * the user turns it on. Main owns the folder and the copies; this card only
 * starts a choice or a restore and says what happened. A cancelled folder
 * dialog says nothing.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AUTO_BACKUP_INTERVALS,
  AUTO_BACKUP_KEEP_MAX,
  AUTO_BACKUP_KEEP_MIN,
  type AutoBackupCopy,
  type AutoBackupFolderResult,
  type AutoBackupInterval,
  type AutoBackupProblem,
  type AutoBackupRestoreResult
} from '@shared/autoBackup'
import { useQuestionFocus } from '../hooks/useQuestionFocus'
import { useAutoBackupStatus } from '../queries/autoBackup'
import { useSettingsStore } from '../stores/settings'
import LinkedDialog from './LinkedDialog'
import NumberStepper from './NumberStepper'
import SegmentedControl from './SegmentedControl'
import { SETTINGS_BUTTON, SettingCard, SettingRow } from './SettingRow'
import Toggle from './Toggle'

const INTERVAL_LABEL_KEYS = {
  daily: 'settings.autoBackup.interval.daily',
  '3d': 'settings.autoBackup.interval.3d',
  weekly: 'settings.autoBackup.interval.weekly'
} as const satisfies Record<AutoBackupInterval, string>

const ERROR_KEYS = {
  failed: 'settings.autoBackup.error.failed',
  folder: 'settings.autoBackup.error.folder',
  integrity: 'settings.autoBackup.error.integrity'
} as const satisfies Record<AutoBackupProblem, string>

const FOLDER_FAILURE_KEYS = {
  failed: 'settings.autoBackup.error.folder',
  'rate-limited': 'settings.autoBackup.tooMany'
} as const

const RESTORE_FAILURE_KEYS = {
  off: 'settings.autoBackup.restoreOff',
  unknown: 'settings.autoBackup.unknown',
  'not-a-backup': 'settings.autoBackup.restoreNotBackup',
  newer: 'settings.autoBackup.restoreNewer',
  failed: 'settings.autoBackup.restoreFailed',
  'rate-limited': 'settings.autoBackup.tooMany'
} as const satisfies Record<Extract<AutoBackupRestoreResult, { ok: false }>['reason'], string>

function formatWhen(at: number, language: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(at)
}

/** B, KB, or MB. One decimal while the number is under 10, except for bytes. */
function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB'] as const
  let value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const shown = unit === 0 || value >= 10 ? String(Math.round(value)) : value.toFixed(1)
  return `${shown} ${units[unit]}`
}

/** One copy in the list, or the question in its place. */
function CopyRow({
  copy,
  asking,
  question,
  busy,
  onAsk,
  onCancel,
  onConfirm
}: {
  copy: AutoBackupCopy
  asking: boolean
  question: string
  busy: boolean
  onAsk: () => void
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const { askRef, cancelRef } = useQuestionFocus(asking)
  return (
    <li className="flex flex-wrap items-center justify-between gap-[var(--space-2)]">
      {asking ? (
        <div role="group" aria-label={question}>
          <p className="text-xs text-[var(--text)]">{question}</p>
          <div className="mt-[var(--space-2)] flex flex-wrap gap-[var(--space-2)]">
            <button ref={cancelRef} type="button" className={SETTINGS_BUTTON} onClick={onCancel}>
              {t('settings.autoBackup.list.cancel')}
            </button>
            <button
              type="button"
              className={`${SETTINGS_BUTTON} font-semibold`}
              onClick={onConfirm}
            >
              {t('settings.autoBackup.list.confirm')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <span className="text-xs text-[var(--text)]">
            {formatWhen(copy.createdAt, i18n.language)}
            {' · '}
            {formatBytes(copy.bytes)}
            {copy.beforeRestore ? (
              <span className="mt-[var(--space-0-5)] block text-[var(--text-dim)]">
                {t('settings.autoBackup.list.beforeRestore')}
              </span>
            ) : null}
          </span>
          {copy.hasHistory ? (
            <button
              // While a restore runs the dialog keeps focus: this copy may
              // be gone from the list when it ends.
              ref={busy ? undefined : askRef}
              type="button"
              className={SETTINGS_BUTTON}
              aria-disabled={busy}
              onClick={onAsk}
            >
              {t('settings.autoBackup.list.restore')}
            </button>
          ) : (
            <span className="text-xs text-[var(--text-dim)]">
              {t('settings.autoBackup.list.noHistory')}
            </span>
          )}
        </>
      )}
    </li>
  )
}

export default function AutoBackupCard(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const enabled = useSettingsStore((s) => s.settings.autoBackup)
  const interval = useSettingsStore((s) => s.settings.autoBackupInterval)
  const keep = useSettingsStore((s) => s.settings.autoBackupKeep)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const status = useAutoBackupStatus()
  const [open, setOpen] = useState(false)
  const [askingId, setAskingId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [restoreMessage, setRestoreMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const changeFolder = async (choose: () => Promise<AutoBackupFolderResult>): Promise<void> => {
    if (busy) return
    setBusy(true)
    const result = await choose().catch(() => ({ ok: false, reason: 'failed' }) as const)
    if (result.ok) setNotice('')
    else if (result.reason !== 'cancelled') setNotice(t(FOLDER_FAILURE_KEYS[result.reason]))
    setBusy(false)
  }

  const restore = async (id: string): Promise<void> => {
    if (busy) return
    setBusy(true)
    setAskingId(null)
    setRestoreMessage('')
    const result = await window.vrx
      .restoreAutoBackup({ id })
      .catch(() => ({ ok: false, reason: 'failed' }) as const)
    setRestoreMessage(
      t(result.ok ? 'settings.autoBackup.restored' : RESTORE_FAILURE_KEYS[result.reason])
    )
    setBusy(false)
  }

  const question = t(
    status?.copies.some((copy) => copy.beforeRestore)
      ? 'settings.autoBackup.list.askAgain'
      : 'settings.autoBackup.list.ask'
  )
  const errorText =
    notice !== '' ? notice : status?.lastError ? t(ERROR_KEYS[status.lastError]) : ''
  // Blank until main has answered: naming VRX's own folder would be a guess.
  const folderText = status?.usingDefaultFolder
    ? t('settings.autoBackup.folder.default')
    : status?.folderName

  return (
    <>
      <SettingCard
        expanded={enabled}
        parent={
          <SettingRow
            label={t('settings.autoBackup.label')}
            description={t('settings.autoBackup.description')}
            more={
              <>
                <p className="mt-[var(--space-0-5)] text-xs text-[var(--text-dim)]">
                  {status?.lastBackupAt != null
                    ? t('settings.autoBackup.last', {
                        time: formatWhen(status.lastBackupAt, i18n.language)
                      })
                    : t('settings.autoBackup.none')}
                </p>
                <p
                  role="status"
                  className="mt-[var(--space-0-5)] text-xs text-[var(--error)] empty:hidden"
                >
                  {errorText}
                </p>
              </>
            }
          >
            <div className="flex flex-wrap items-center justify-end gap-[var(--space-2)]">
              <button
                type="button"
                className={SETTINGS_BUTTON}
                onClick={() => {
                  setRestoreMessage('')
                  setAskingId(null)
                  setOpen(true)
                }}
              >
                {t('settings.autoBackup.restoreButton')}
              </button>
              <Toggle
                checked={enabled}
                ariaLabel={t('settings.autoBackup.aria')}
                onChange={(checked) => updateSettings({ autoBackup: checked })}
              />
            </div>
          </SettingRow>
        }
      >
        <SettingRow label={t('settings.autoBackup.interval.label')}>
          <SegmentedControl
            values={AUTO_BACKUP_INTERVALS}
            active={interval}
            labelKeys={INTERVAL_LABEL_KEYS}
            ariaLabel={t('settings.autoBackup.interval.aria')}
            onChange={(value) => updateSettings({ autoBackupInterval: value })}
          />
        </SettingRow>
        <SettingRow label={t('settings.autoBackup.keep.label')}>
          <NumberStepper
            value={keep}
            min={AUTO_BACKUP_KEEP_MIN}
            max={AUTO_BACKUP_KEEP_MAX}
            ariaLabel={t('settings.autoBackup.keep.aria')}
            onChange={(next) => updateSettings({ autoBackupKeep: next })}
          />
        </SettingRow>
        <SettingRow
          label={t('settings.autoBackup.folder.label')}
          description={<span className="text-[var(--text)]">{folderText}</span>}
        >
          <div className="flex flex-wrap items-center justify-end gap-[var(--space-2)]">
            <button
              type="button"
              className={SETTINGS_BUTTON}
              aria-disabled={busy}
              onClick={() => void changeFolder(() => window.vrx.chooseAutoBackupFolder())}
            >
              {t('settings.autoBackup.folder.change')}
            </button>
            {status?.usingDefaultFolder === false ? (
              <button
                type="button"
                className={SETTINGS_BUTTON}
                aria-disabled={busy}
                onClick={() => void changeFolder(() => window.vrx.resetAutoBackupFolder())}
              >
                {t('settings.autoBackup.folder.useDefault')}
              </button>
            ) : null}
          </div>
        </SettingRow>
      </SettingCard>
      {open ? (
        <LinkedDialog
          title={t('settings.autoBackup.label')}
          busy={busy}
          onClose={() => {
            if (busy) return
            setOpen(false)
            setAskingId(null)
          }}
        >
          {status === undefined || status.copies.length === 0 ? (
            <p className="text-xs text-[var(--text-dim)]">{t('settings.autoBackup.list.empty')}</p>
          ) : (
            <ul className="flex flex-col gap-[var(--space-2)]">
              {status.copies.map((copy) => (
                <CopyRow
                  key={copy.id}
                  copy={copy}
                  asking={askingId === copy.id}
                  question={question}
                  busy={busy}
                  onAsk={() => {
                    if (busy) return
                    setRestoreMessage('')
                    setAskingId(copy.id)
                  }}
                  onCancel={() => setAskingId(null)}
                  onConfirm={() => void restore(copy.id)}
                />
              ))}
            </ul>
          )}
          <p role="status" className="mt-[var(--space-2)] text-xs text-[var(--text)] empty:hidden">
            {restoreMessage}
          </p>
        </LinkedDialog>
      ) : null}
    </>
  )
}
