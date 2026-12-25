import type { ComponentProps } from 'react'

/** The small bordered button of the dialogs (DESIGN.md §10). */
export default function SmallButton({
  className = '',
  ...props
}: ComponentProps<'button'>): React.JSX.Element {
  return (
    <button
      type="button"
      {...props}
      className={`rounded-control border border-[var(--border)] px-[var(--space-3)] py-[var(--space-2)] text-[12px] text-[var(--text)] hover:bg-[var(--surface-hover)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-dim)] disabled:opacity-50 motion-safe:transition-colors ${className}`}
    />
  )
}
