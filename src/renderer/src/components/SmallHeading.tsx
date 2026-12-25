/** The small capitals over one part of a page, sheet, panel or dialog. `className`
 *  is the space around them. */
export default function SmallHeading({
  as: Heading = 'h3',
  className = 'mb-[var(--space-2)]',
  children
}: {
  as?: 'h2' | 'h3'
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Heading
      className={`text-[10.5px] font-semibold uppercase tracking-[1.4px] text-[var(--text-dim)] ${className}`}
    >
      {children}
    </Heading>
  )
}
