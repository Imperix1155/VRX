import { useTranslation } from 'react-i18next'
import { useReorderMode } from '../hooks/useReorderMode'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import Button from './Button'
import { ResetOrderButton } from './ReorderControls'
import { SwitchRow } from './SettingRow'
import SmallPanel from './SmallPanel'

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
  const { start } = useReorderMode()
  return (
    // The negative margin keeps the button from making the header line taller.
    <div className="-my-[var(--space-1)] shrink-0">
      <SmallPanel
        label={t('reorder.setting.label')}
        className="w-[320px] max-w-[calc(100vw-48px)]"
        button={(toggle) => (
          <Button {...toggle} look="quiet" size="small">
            {t('reorder.setting.open')}
          </Button>
        )}
      >
        <SwitchRow
          label={t('reorder.setting.label')}
          description={t('reorder.setting.description')}
          checked={quickReorder}
          onChange={(checked) => updateSettings({ quickReorder: checked })}
        />
        <div className="flex items-center gap-[var(--space-2)]">
          <Button
            look="strong"
            className="flex-1"
            onClick={() => {
              start()
              useUiStore.getState().setActiveTab('dashboard')
            }}
          >
            {t('reorder.setting.start')}
          </Button>
          <ResetOrderButton className="flex-1" />
        </div>
      </SmallPanel>
    </div>
  )
}
