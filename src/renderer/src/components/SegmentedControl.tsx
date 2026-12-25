import { useTranslation } from 'react-i18next'
import { pickByArrow } from '../utils/pickByArrow'

/**
 * One choice from a short list (DESIGN.md §8). A `radiogroup` with one Tab stop, whose
 * arrow keys choose at once. The bubble under the chosen word is placed by CSS
 * (`.segmented-bubble` in main.css). The track names no `rounded-[..]` utility on
 * purpose, so it keeps the glass 20 px radius.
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
  /** Words that keep a color of their own, chosen or not: the platform names. */
  textColors?: Partial<Record<T, string>>
  /** Nothing can be chosen for now. The options can still take focus. */
  disabled?: boolean
  dense?: boolean
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      className={`segmented glass relative flex p-[4px] gap-[2px] shrink-0 ${className}`}
      role="radiogroup"
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
    >
      <span className="segmented-bubble" aria-hidden="true" />
      {values.map((value) => {
        const isChosen = value === active
        const color = textColors?.[value]
        // `Record<T, string>[T]` stays generic, so it misses i18next 27's
        // string-key overload. A `string` binding selects that overload.
        const labelKey: string = labelKeys[value]
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={isChosen}
            aria-disabled={disabled || undefined}
            tabIndex={isChosen ? 0 : -1}
            onClick={() => {
              if (!disabled) onChange(value)
            }}
            onKeyDown={(event) => {
              if (!disabled) pickByArrow(event, values, value, onChange)
            }}
            className={[
              'relative z-10 flex-1 text-[12.5px] font-semibold py-[6px] rounded-[9px]',
              dense ? 'px-[8px]' : 'px-[13px]',
              'border-0 bg-transparent motion-safe:transition-colors whitespace-nowrap',
              disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
              color ? '' : isChosen ? 'text-[var(--text)]' : 'text-[var(--text-dim)]'
            ].join(' ')}
            style={color ? { color } : undefined}
          >
            {t(labelKey)}
          </button>
        )
      })}
    </div>
  )
}
