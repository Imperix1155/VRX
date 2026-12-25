import type { ComponentProps } from 'react'

const LOOKS = {
  /** What a page or a list offers on the side: Refresh, See all, Copy link. */
  quiet:
    'bg-[var(--control-fill)] text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)]',
  /** The same with more weight: what opens a part of a profile. */
  strong:
    'bg-[var(--control-fill)] font-semibold text-[var(--text)] hover:bg-[var(--control-fill-hover)]',
  bordered: 'border border-[var(--border)] text-[var(--text)] hover:bg-[var(--surface-hover)]',
  /** Only a word until the pointer is on it. */
  plain: 'text-[var(--text-dim)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]',
  /** An action inside a line of text. */
  word: 'font-semibold text-[var(--text)] hover:bg-[var(--surface-hover)]',
  confirm:
    'border border-[var(--control-active-border)] bg-[var(--control-fill-hover)] font-semibold text-[var(--text)] hover:brightness-110 active:brightness-95',
  /** What the user may not get back alone: Unfriend, Block, Unlink. */
  danger:
    'border border-[color-mix(in_srgb,var(--error)_var(--pill-edge-strong),transparent)] bg-[color-mix(in_srgb,var(--error)_var(--pill-tint),transparent)] font-semibold text-[var(--error)] hover:brightness-110 active:brightness-95',
  /** Join and a platform's own action: the caller gives the colors. */
  tinted: 'border font-semibold hover:brightness-110 active:brightness-95'
}

const SIZES = {
  /** Inside a line of small text. */
  inline: 'px-[var(--space-1)] text-xs',
  small: 'px-[var(--space-3)] py-[var(--space-1)] text-xs',
  medium: 'px-[var(--space-3)] py-[var(--space-2)] text-xs',
  large: 'px-[var(--space-4)] py-[var(--space-2)] text-sm'
}

/**
 * A button with a word on it (DESIGN.md §8). One that stays on screen while it
 * works takes `aria-disabled`: a disabled one would drop keyboard focus.
 */
export default function Button({
  look = 'bordered',
  size = 'medium',
  className = '',
  ...button
}: ComponentProps<'button'> & {
  look?: keyof typeof LOOKS
  size?: keyof typeof SIZES
}): React.JSX.Element {
  return (
    <button
      type="button"
      {...button}
      className={`shrink-0 rounded-control disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50 motion-safe:transition ${LOOKS[look]} ${SIZES[size]} ${className}`}
    />
  )
}
