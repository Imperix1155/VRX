import { JOIN_STYLE } from '../utils/instancePill'

/**
 * The green Join of friend details, the hot instance sheet, the linked
 * accounts' chooser and the join confirmation. Use `aria-disabled` while a Join
 * runs: a button that turned itself off would drop keyboard focus to the page.
 */
export default function JoinButton({
  className = '',
  style,
  ...button
}: React.ComponentProps<'button'>): React.JSX.Element {
  return (
    <button
      type="button"
      {...button}
      className={`rounded-control border px-[var(--space-4)] py-[var(--space-2)] text-sm font-semibold hover:brightness-110 active:brightness-95 focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:brightness-100 aria-disabled:active:brightness-100 motion-safe:transition-[filter] ${className}`}
      style={{ ...JOIN_STYLE, ...style }}
    />
  )
}
