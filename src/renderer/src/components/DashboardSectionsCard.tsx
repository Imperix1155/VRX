/**
 * Settings → Dashboard "Sections" card (owner, 2026-10-27): every section
 * below the Dashboard numbers, in the layout's order, each with an On/Off
 * switch. Hot Instances and Popular now also have Compact. Reorder on the
 * heading opens the Dashboard in reorder mode, which is where order and
 * width are changed. The layout is that order; this list only reads it.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { DashboardCell } from '@shared/dashboardLayout'
import type { DashboardSection } from '@shared/types'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { SECTION_SETTINGS } from '../utils/dashboardSections'
import Toggle from './Toggle'

const REORDER_BUTTON =
  'shrink-0 cursor-pointer rounded-control bg-[var(--control-fill)] px-[var(--space-3)] py-[3px] text-xs text-[var(--text-dim)] ' +
  'hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)] ' +
  'motion-safe:transition-colors'

export default function DashboardSectionsCard(): React.JSX.Element {
  const { t } = useTranslation()
  const headingId = useId()
  const layout = useSettingsStore((s) => s.settings.dashboardLayout)
  const compact = useSettingsStore((s) => s.settings.dashboardCompact)
  const settings = useSettingsStore((s) => s.settings)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const content = layout.filter(
    (cell): cell is DashboardCell & { section: DashboardSection } => cell.section !== 'stats'
  )

  return (
    <div className="setting-card">
      <div className="flex items-center justify-between gap-[var(--space-3)]">
        <div className="min-w-0">
          <p id={headingId} className="text-sm font-medium text-[var(--text)]">
            {t('settings.dashboard.sections.label')}
          </p>
          <p className="text-xs text-[var(--text-dim)]">
            {t('settings.dashboard.sections.description')}
          </p>
        </div>
        <button
          type="button"
          className={REORDER_BUTTON}
          onClick={() => {
            useUiStore.getState().setReorderMode(true)
            useUiStore.getState().setActiveTab('dashboard')
          }}
        >
          {t('reorder.start')}
        </button>
      </div>
      {/* Five rows: a tighter gap than other child lists keeps the whole
          page inside the 900x670 window. */}
      <ol aria-labelledby={headingId} className="setting-children gap-[var(--space-0-5)]">
        {content.map((cell) => {
          const section = cell.section
          const { labelKey, setting } = SECTION_SETTINGS[section]
          const name = t(labelKey)
          const compactSection = section === 'hot' || section === 'popular' ? section : null
          return (
            <li key={section} className="setting-row">
              <p className="text-sm text-[var(--text)]">{name}</p>
              <div className="flex shrink-0 items-center gap-[var(--space-3)]">
                {compactSection !== null ? (
                  <div className="flex items-center gap-[var(--space-2)]">
                    <span className="text-xs text-[var(--text-dim)]">
                      {t('settings.dashboard.sections.compact')}
                    </span>
                    <Toggle
                      checked={compact[compactSection]}
                      ariaLabel={t('settings.dashboard.sections.compactAria', { name })}
                      onChange={(checked) =>
                        updateSettings({
                          dashboardCompact: { ...compact, [compactSection]: checked }
                        })
                      }
                    />
                  </div>
                ) : null}
                <Toggle
                  checked={settings[setting]}
                  ariaLabel={name}
                  onChange={(checked) => updateSettings({ [setting]: checked })}
                />
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
