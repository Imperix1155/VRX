import { useTranslation } from 'react-i18next'
import { useSegmentedBubble } from '../hooks/useSegmentedBubble'
import { focusRadioSibling, segArrowTarget } from '../utils/segmented'

/**
 * Segmented control (§9 pattern) shared by the settings rows. Radius: the
 * track carries no `rounded-[..]` utility, so .glass's 20px panel radius
 * applies (§3 carve-out; since VRX-225 .glass is @layer components, so a
 * utility WOULD win — omit one deliberately). The bubble is rounded-[16px]
 * (= 20px − 4px inset) to seat concentrically into
 * the track. A11y (audit W5): radiogroup + roving tabindex — one Tab stop,
 * arrows move the selection (same dialect as the TopBar filter).
 * `textColors` (optional) applies a color to an option's WORD itself — the
 * platform-filter precedent (§9.1: VRC blue, CVR orange, never a filled color
 * block; the word is the R12 non-color signifier).
 * `disabled` (optional) freezes the whole control — clicks and arrow keys stop
 * changing the selection (VRX-217: the login tabs lock while a login IPC is in
 * flight so a late result never lands in an unmounted flow). Radios stay
 * focusable (aria-disabled, not the disabled attribute) per ARIA practice;
 * visually the house reduced-opacity affordance.
 */
export default function SegmentedControl<T extends string>({
  values,
  active,
  labelKeys,
  ariaLabel,
  ariaDescribedBy,
  onChange,
  textColors,
  disabled = false,
  dense = false,
  className = ''
}: {
  values: readonly T[]
  active: T
  labelKeys: Record<T, string>
  ariaLabel: string
  /** Id of text that explains the choice (screen readers read it after the name). */
  ariaDescribedBy?: string
  onChange: (value: T) => void
  textColors?: Partial<Record<T, string>>
  disabled?: boolean
  dense?: boolean
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const activeIndex = values.indexOf(active)

  // Sliding bubble measured from the active button — labels are unequal widths
  // ("VRChat" vs "Per platform"), so the old fixed 1/N-width CSS-calc bubble
  // could not line up (it sat 10.5px off on the theme row's "System").
  const { trackRef, bubble } = useSegmentedBubble(activeIndex)

  return (
    <div
      ref={trackRef}
      className={['glass relative flex p-[4px] gap-[2px] shrink-0', className]
        .filter(Boolean)
        .join(' ')}
      role="radiogroup"
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
    >
      {/* Sliding bubble — left/width measured from the active button (see above) */}
      <span
        className="segmented-bubble absolute top-[4px] bottom-[4px] rounded-[16px] pointer-events-none motion-safe:transition-all motion-safe:duration-200"
        style={{
          left: `${bubble.left}px`,
          width: `${bubble.width}px`,
          background: 'var(--seg-bubble-bg)',
          boxShadow: 'var(--seg-bubble-shadow)'
        }}
        aria-hidden="true"
      />
      {values.map((value, index) => {
        // A colored word carries its hue in BOTH states (like the TopBar filter);
        // uncolored options keep the active=full / inactive=dim text treatment.
        const wordColor = textColors?.[value]
        // `Record<T, string>[T]` stays generic, so it misses i18next 27's
        // string-key overload. A `string` binding selects that overload.
        const labelKey: string = labelKeys[value]
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active === value}
            aria-disabled={disabled || undefined}
            tabIndex={active === value ? 0 : -1}
            onClick={() => {
              if (!disabled) onChange(value)
            }}
            onKeyDown={(e) => {
              if (disabled) return
              const next = segArrowTarget(e.key, index, values.length)
              const nextValue = next === null ? undefined : values[next]
              if (next === null || nextValue === undefined) return
              e.preventDefault()
              onChange(nextValue)
              focusRadioSibling(e.currentTarget, next)
            }}
            className={[
              'relative z-10 flex-1 text-[12.5px] font-semibold py-[6px] rounded-[9px]',
              dense ? 'px-[8px]' : 'px-[13px]',
              'border-0 bg-transparent motion-safe:transition-colors whitespace-nowrap',
              disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
              wordColor != null
                ? ''
                : active === value
                  ? 'text-[var(--text)]'
                  : 'text-[var(--text-dim)]'
            ].join(' ')}
            style={wordColor != null ? { color: wordColor } : undefined}
          >
            {t(labelKey)}
          </button>
        )
      })}
    </div>
  )
}
