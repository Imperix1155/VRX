/**
 * Hot Instances header row (VRX-78, VRX-285): optional section heading, any
 * extra control (the Dashboard's "See all"), the quick-access threshold
 * stepper, and the quiet "?" help toggle with its inline explanation. Shared by
 * the Dashboard section and the Hot Instances page so both stay identical.
 */
import { forwardRef, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HOT_INSTANCE_THRESHOLD_MAX, HOT_INSTANCE_THRESHOLD_MIN } from '@shared/constants'
import { useSettingsStore } from '../stores/settings'
import NumberStepper from './NumberStepper'

interface HotInstancesHeaderProps {
  /** The section's `h2` (Dashboard). The page omits it: the TopBar owns its heading. */
  heading?: React.ReactNode
  /** Extra control placed before the stepper. */
  extra?: React.ReactNode
}

/** The ref reaches the threshold stepper: the sheet's stable focus fallback. */
const HotInstancesHeader = forwardRef<HTMLElement, HotInstancesHeaderProps>(
  function HotInstancesHeader({ heading, extra }, stepperRef) {
    const { t } = useTranslation()
    const [helpOpen, setHelpOpen] = useState(false)
    const helpId = useId()
    const threshold = useSettingsStore((s) => s.settings.hotInstanceThreshold)
    const updateSettings = useSettingsStore((s) => s.updateSettings)
    return (
      <>
        {/* One line. The heading truncates. Under 30rem the Min. friends
            words hide. Under 16rem See all shortens and the stepper tightens,
            so See all, the stepper and ? stay inside a one-third section. */}
        <div className="dashboard-section-header">
          {heading ?? <span />}
          <div className="hot-header-controls ml-auto">
            {extra}
            {/* Named like Explore's "Worlds shown" stepper, so the number is
                not a bare digit. Hidden when the row is too narrow to keep
                the controls on this line. */}
            <span
              className="hot-header-label canvas-text text-sm text-[var(--text-dim)]"
              aria-hidden="true"
            >
              {t('dashboard.hotThresholdLabel')}
            </span>
            <NumberStepper
              ref={stepperRef}
              className="hot-header-stepper"
              value={threshold}
              min={HOT_INSTANCE_THRESHOLD_MIN}
              max={HOT_INSTANCE_THRESHOLD_MAX}
              onChange={(next) => updateSettings({ hotInstanceThreshold: next })}
              ariaLabel={t('dashboard.hotThresholdAria')}
            />
            <button
              type="button"
              aria-label={t('dashboard.hotHelp.label')}
              title={t('dashboard.hotHelp.label')}
              aria-expanded={helpOpen}
              aria-controls={helpId}
              onClick={() => setHelpOpen((open) => !open)}
              className="hot-header-help glass grid h-[var(--space-8)] w-[var(--space-8)] shrink-0 place-items-center rounded-full text-sm font-semibold text-[var(--text-dim)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]"
            >
              <span aria-hidden="true">?</span>
            </button>
          </div>
        </div>
        <div
          id={helpId}
          hidden={!helpOpen}
          className="glass glass-layer mb-[var(--space-3)] p-[var(--space-4)] text-sm leading-relaxed text-[var(--text-dim)]"
        >
          <p>{t('dashboard.hotHelp.description')}</p>
          <p className="mt-[var(--space-2)]">
            {t('dashboard.hotHelp.threshold', {
              min: HOT_INSTANCE_THRESHOLD_MIN,
              max: HOT_INSTANCE_THRESHOLD_MAX
            })}
          </p>
        </div>
      </>
    )
  }
)

export default HotInstancesHeader

/** Empty state when nothing reaches the threshold (Dashboard and Hot Instances page). */
export function HotInstancesEmpty({ threshold }: { threshold: number }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="glass glass-layer flex flex-col items-center justify-center text-center p-[var(--space-10)] min-h-[180px]">
      <p className="text-[var(--text-dim)] text-sm font-semibold">{t('dashboard.emptyHeading')}</p>
      <p className="text-[var(--text-dim)] text-xs mt-[var(--space-1)]">
        {/* `threshold` (not `count`) — interpolation only, no plural-suffix lookup. */}
        {t('dashboard.emptyHint', { threshold })}
      </p>
    </div>
  )
}
