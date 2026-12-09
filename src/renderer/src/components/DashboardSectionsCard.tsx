/**
 * Settings → Dashboard "Sections" card (owner, 2026-10-27): every section
 * below the Dashboard numbers in its Dashboard order, each with move up/down
 * and an On/Off switch. One card instead of a row per section keeps the page
 * inside the 900x670 window. Quick launch (owner, 2026-11-18) is a section
 * like the others.
 *
 * The list (`dashboardSections`) owns the order; every move also writes
 * `dashboardSectionOrder` so an older build still shows Popular now and Hot
 * Instances in the same order. Edge buttons stay focusable (`aria-disabled`)
 * so a move to the top or bottom never drops keyboard focus.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  dashboardLayoutPatch,
  resolveDashboardLayout,
  type DashboardCell
} from '@shared/dashboardLayout'
import type { DashboardSection } from '@shared/types'
import { moveItem } from '../utils/reorder'
import { useSettingsStore } from '../stores/settings'
import { SECTION_SETTINGS } from '../utils/dashboardSections'
import Toggle from './Toggle'

export default function DashboardSectionsCard(): React.JSX.Element {
  const { t } = useTranslation()
  const headingId = useId()
  const dashboardLayout = useSettingsStore((s) => s.settings.dashboardLayout)
  const dashboardSections = useSettingsStore((s) => s.settings.dashboardSections)
  const sections = useMemo(
    () => resolveDashboardLayout({ dashboardLayout, dashboardSections }),
    [dashboardLayout, dashboardSections]
  )
  const settings = useSettingsStore((s) => s.settings)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const [announcement, setAnnouncement] = useState('')

  const content = sections.filter(
    (cell): cell is DashboardCell & { section: DashboardSection } => cell.section !== 'stats'
  )
  const move = (section: DashboardSection, by: -1 | 1): void => {
    const statsAt = sections.findIndex((cell) => cell.section === 'stats')
    const from = content.findIndex((cell) => cell.section === section)
    const to = from + by
    if (from < 0 || to < 0 || to >= content.length) return
    const nextContent = moveItem(content, from, to)
    const next: DashboardCell[] = [...nextContent]
    if (statsAt >= 0) {
      const stats = sections[statsAt]
      if (stats) next.splice(Math.min(statsAt, next.length), 0, stats)
    }
    updateSettings(dashboardLayoutPatch(next))
    setAnnouncement(
      t('settings.dashboard.sections.moved', {
        name: t(SECTION_SETTINGS[section].labelKey),
        position: to + 1,
        count: content.length
      })
    )
  }

  return (
    <div className="setting-card">
      <div>
        <p id={headingId} className="text-sm font-medium text-[var(--text)]">
          {t('settings.dashboard.sections.label')}
        </p>
        <p className="text-xs text-[var(--text-dim)]">
          {t('settings.dashboard.sections.description')}
        </p>
      </div>
      {/* Five rows: a tighter gap than other child lists keeps the whole
          page inside the 900x670 window. */}
      <ol aria-labelledby={headingId} className="setting-children gap-[var(--space-0-5)]">
        {content.map((cell, index) => {
          const section = cell.section
          const { labelKey, setting } = SECTION_SETTINGS[section]
          const name = t(labelKey)
          return (
            <li key={section} className="setting-row">
              <p className="text-sm text-[var(--text)]">{name}</p>
              <div className="flex shrink-0 items-center gap-[var(--space-2)]">
                <div className="glass flex items-center gap-[2px] p-[4px]">
                  <MoveButton
                    glyph="↑"
                    label={t('settings.dashboard.sections.moveUp', { name })}
                    atEdge={index === 0}
                    onMove={() => move(section, -1)}
                  />
                  <MoveButton
                    glyph="↓"
                    label={t('settings.dashboard.sections.moveDown', { name })}
                    atEdge={index === content.length - 1}
                    onMove={() => move(section, 1)}
                  />
                </div>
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
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  )
}

/** A round step button, styled like the number stepper's. */
function MoveButton({
  glyph,
  label,
  atEdge,
  onMove
}: {
  glyph: string
  label: string
  atEdge: boolean
  onMove: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={atEdge || undefined}
      onClick={atEdge ? undefined : onMove}
      className={[
        'grid h-[24px] w-[24px] place-items-center rounded-full border-0 text-[13px] font-semibold',
        'bg-[color-mix(in_srgb,var(--text)_8%,transparent)] motion-safe:transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]',
        atEdge
          ? 'text-[var(--text-faint)] cursor-default'
          : 'text-[var(--text)] cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_14%,transparent)]'
      ].join(' ')}
    >
      <span aria-hidden="true">{glyph}</span>
    </button>
  )
}
