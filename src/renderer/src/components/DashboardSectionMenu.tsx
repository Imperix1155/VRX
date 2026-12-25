import { useTranslation } from 'react-i18next'
import {
  DASHBOARD_SPANS,
  type DashboardAlone,
  type DashboardBlock,
  type DashboardCell
} from '@shared/dashboardLayout'
import type { Settings } from '@shared/settings'
import { asTranslate } from '../i18n/translate'
import { useSettingsStore } from '../stores/settings'
import { blockName, WIDTH_KEYS } from '../utils/dashboardSections'
import type { MenuPoint } from '../utils/menu'
import { moveItem } from '../utils/reorder'
import { MenuHeading, MenuItem, MenuLine } from './ContextMenu'
import { ReorderMenu } from './ReorderControls'

const ALONE_KEYS: Record<DashboardAlone, string> = {
  fill: 'reorder.alone.fill',
  keep: 'reorder.alone.keep'
}

/** The right-click menu of one Dashboard block (the number row or a section):
 *  its width, what it does alone in a row, Compact and its place, all without
 *  reorder mode. */
export function DashboardSectionMenu({
  section,
  shown,
  point,
  onClose
}: {
  section: DashboardBlock
  /** The blocks on screen, in order: a move goes past those that are not. */
  shown: readonly DashboardBlock[]
  point: MenuPoint
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const layout = useSettingsStore((s) => s.settings.dashboardLayout)
  const compact = useSettingsStore((s) => s.settings.dashboardCompact)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const cell = layout.find((item) => item.section === section)

  const change = (settings: Partial<Settings>): void => {
    updateSettings(settings)
    onClose()
  }
  const changeCell = (next: Partial<DashboardCell>): void =>
    change({
      dashboardLayout: layout.map((item) => (item === cell ? { ...item, ...next } : item))
    })
  const at = shown.indexOf(section)
  const placeOf = (block: DashboardBlock): number =>
    layout.findIndex((item) => item.section === block)
  const moves = [
    { label: 'reorder.moveUp', past: shown[at - 1] },
    { label: 'reorder.moveDown', past: shown[at + 1] }
  ]

  return (
    <ReorderMenu
      label={t('reorder.sectionMenu', { name: blockName(section, asTranslate(t)) })}
      point={point}
      onClose={onClose}
    >
      <MenuHeading>{t('reorder.widthLabel')}</MenuHeading>
      {DASHBOARD_SPANS.map((span) => (
        <MenuItem
          key={span}
          role="menuitemradio"
          checked={cell?.span === span}
          onClick={() => changeCell({ span })}
        >
          {t(WIDTH_KEYS[span])}
        </MenuItem>
      ))}
      <MenuHeading>{t('reorder.alone.label')}</MenuHeading>
      {(['fill', 'keep'] as const).map((alone) => (
        <MenuItem
          key={alone}
          role="menuitemradio"
          checked={cell?.alone === alone}
          onClick={() => changeCell({ alone })}
        >
          {t(ALONE_KEYS[alone])}
        </MenuItem>
      ))}
      <MenuLine />
      {section === 'hot' || section === 'popular' ? (
        <>
          <MenuItem
            role="menuitemcheckbox"
            checked={compact[section]}
            onClick={() =>
              change({ dashboardCompact: { ...compact, [section]: !compact[section] } })
            }
          >
            {t('settings.dashboard.sections.compact')}
          </MenuItem>
          <MenuLine />
        </>
      ) : null}
      {moves.map(({ label, past }) => (
        <MenuItem
          key={label}
          aria-disabled={past === undefined || undefined}
          onClick={() => {
            if (past !== undefined)
              change({ dashboardLayout: moveItem(layout, placeOf(section), placeOf(past)) })
          }}
        >
          {t(label)}
        </MenuItem>
      ))}
    </ReorderMenu>
  )
}
