/** The rows, cards and buttons every settings page and the welcome setup share. */
import { useId, useLayoutEffect, useRef } from 'react'
import Toggle from './Toggle'

/** What every small button in Settings wears. A busy one stays focusable (`aria-disabled`). */
export const SETTINGS_BUTTON =
  'shrink-0 inline-flex items-center gap-[var(--space-1)] whitespace-nowrap px-[var(--space-3)] py-[var(--space-1)] rounded-[10px] text-[13px] font-medium border border-[var(--border)] bg-[var(--control-fill)] hover:bg-[var(--control-fill-hover)] text-[var(--text)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-not-allowed aria-disabled:opacity-60'

interface SettingTextProps {
  label: string
  /** Left out when the name says it all, or a line in `more` takes the note's place. */
  description?: React.ReactNode
  /** Names the note, so a control can be read with it. */
  descriptionId?: string
  /** Lines under the note: a status, an error. */
  more?: React.ReactNode
}

/** A setting's name with its note under it. */
export function SettingText({
  label,
  description,
  descriptionId,
  more
}: SettingTextProps): React.JSX.Element {
  return (
    <div className="min-w-0">
      <p className="text-sm font-medium text-[var(--text)]">{label}</p>
      {description === undefined ? null : (
        <p id={descriptionId} className="mt-[var(--space-0-5)] text-xs text-[var(--text-dim)]">
          {description}
        </p>
      )}
      {more}
    </div>
  )
}

/** One setting: its name and note beside its control. `card` gives it a card of its own. */
export function SettingRow({
  card = false,
  children,
  ...text
}: SettingTextProps & { card?: boolean; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className={card ? 'setting-card setting-row' : 'setting-row'}>
      <SettingText {...text} />
      {children}
    </div>
  )
}

/** One labeled On/Off row. The note is read with the switch, not only seen beside it. */
export function SwitchRow({
  label,
  description,
  ariaLabel = label,
  card,
  checked,
  onChange
}: {
  label: string
  description: string
  ariaLabel?: string
  card?: boolean
  checked: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  const descriptionId = useId()
  return (
    <SettingRow card={card} label={label} description={description} descriptionId={descriptionId}>
      <Toggle
        checked={checked}
        ariaLabel={ariaLabel}
        ariaDescribedBy={descriptionId}
        onChange={onChange}
      />
    </SettingRow>
  )
}

/** A card whose `children` open under `parent`. They stay mounted, so the
 *  height can move both ways and a choice made there is kept; `inert` takes
 *  every hidden control out of reach at once. */
export function SettingCard({
  parent,
  expanded,
  children,
  className
}: {
  parent: React.ReactNode
  expanded: boolean
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  const card = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!expanded && content.current?.contains(document.activeElement)) {
      card.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus()
    }
  }, [expanded])
  return (
    <div
      ref={card}
      className={className === undefined ? 'setting-card' : `setting-card ${className}`}
    >
      {parent}
      <div
        ref={content}
        className="setting-disclosure"
        data-expanded={expanded}
        inert={!expanded}
        aria-hidden={!expanded}
      >
        <div className="setting-disclosure-clip">
          <div className="setting-children">{children}</div>
        </div>
      </div>
    </div>
  )
}
