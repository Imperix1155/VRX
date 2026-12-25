import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useReorderMode } from '../hooks/useReorderMode'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { SwitchRow } from './SettingRow'
import SmallPanel from './SmallPanel'

const BUTTON_CLASS =
  'rounded-control bg-[var(--control-fill)] px-[var(--space-3)] text-xs cursor-pointer ' +
  'hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)] ' +
  'motion-safe:transition-colors'

/**
 * Settings → Appearance → Sidebar pages → "Order" (owner, 2026-11-15): the
 * "Quick reorder" switch, a button that starts reorder mode on the Dashboard,
 * and "Reset order". The switch only decides whether a right-click offers
 * "Reorder"; the button works either way. They sit behind one button because
 * Appearance has no spare line at 900x670.
 */
export default function QuickReorderMenu(): React.JSX.Element {
  const { t } = useTranslation()
  const quickReorder = useSettingsStore((s) => s.settings.quickReorder)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const { start, reset, isDefault } = useReorderMode()
  const [announcement, setAnnouncement] = useState('')
  return (
    // The negative margin keeps the button from making the header line taller.
    <div className="-my-[3px] shrink-0">
      <SmallPanel
        label={t('reorder.setting.label')}
        className="w-[320px] max-w-[calc(100vw-48px)]"
        button={(toggle) => (
          <button
            {...toggle}
            type="button"
            className={`${BUTTON_CLASS} py-[3px] text-[var(--text-dim)]`}
          >
            {t('reorder.setting.open')}
          </button>
        )}
      >
        <SwitchRow
          label={t('reorder.setting.label')}
          description={t('reorder.setting.description')}
          checked={quickReorder}
          onChange={(checked) => updateSettings({ quickReorder: checked })}
        />
        <div className="flex items-center gap-[var(--space-2)]">
          <button
            type="button"
            className={`${BUTTON_CLASS} flex-1 py-[var(--space-2)] font-semibold text-[var(--text)]`}
            onClick={() => {
              start()
              useUiStore.getState().setActiveTab('dashboard')
            }}
          >
            {t('reorder.setting.start')}
          </button>
          <button
            type="button"
            title={t('reorder.resetNote')}
            aria-disabled={isDefault || undefined}
            className={`${BUTTON_CLASS} flex-1 py-[var(--space-2)] ${isDefault ? 'text-[var(--text-faint)]' : 'text-[var(--text-dim)]'}`}
            onClick={() => {
              if (isDefault) return
              reset()
              setAnnouncement(t('reorder.resetDone'))
            }}
          >
            {t('reorder.reset')}
          </button>
        </div>
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </SmallPanel>
    </div>
  )
}
