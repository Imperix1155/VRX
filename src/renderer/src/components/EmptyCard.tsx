/** What a page says when there is nothing to list, and what would show here. */
export default function EmptyCard({
  heading,
  hint
}: {
  /** Already translated, like `hint`. */
  heading: string
  hint?: string
}): React.JSX.Element {
  return (
    <div className="glass glass-layer flex flex-col items-center justify-center text-center p-[var(--space-10)] min-h-[180px]">
      <p className="text-sm font-semibold text-[var(--text-dim)]">{heading}</p>
      {hint !== undefined && (
        <p className="mt-[var(--space-1)] max-w-[52ch] text-balance text-xs text-[var(--text-dim)]">
          {hint}
        </p>
      )}
    </div>
  )
}
