import type { RefObject } from 'react'

/** The search field above a list, with × once something is typed. */
export default function SearchBox({
  id,
  inputRef,
  value,
  onChange,
  label,
  placeholder,
  clearLabel,
  maxLength
}: {
  id?: string
  inputRef: RefObject<HTMLInputElement | null>
  value: string
  onChange: (value: string) => void
  /** Already translated, like `placeholder` and `clearLabel`. */
  label: string
  placeholder: string
  clearLabel: string
  maxLength?: number
}): React.JSX.Element {
  return (
    <div role="search" className="relative">
      <input
        ref={inputRef}
        id={id}
        type="text"
        value={value}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        placeholder={placeholder}
        className="glass-layer w-full rounded-control border border-[var(--border)] py-[var(--space-2)] pr-[var(--space-10)] pl-[var(--space-3)] text-sm text-[var(--text)] placeholder:text-[var(--text-faint)] hover:bg-[color-mix(in_srgb,var(--glass-layer),var(--text)_8%)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-colors"
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => {
            onChange('')
            // The button goes away with the search; keep focus in the field.
            inputRef.current?.focus()
          }}
          aria-label={clearLabel}
          className="absolute top-1/2 right-[var(--space-2)] grid h-[24px] w-[24px] -translate-y-1/2 place-items-center rounded-control text-base leading-none text-[var(--text-dim)] hover:bg-[var(--surface-hover)] motion-safe:transition-colors"
        >
          <span aria-hidden="true">×</span>
        </button>
      )}
    </div>
  )
}
