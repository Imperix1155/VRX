/**
 * Favorite star (owner, 2026-11-01). Friends and worlds both use it. The
 * state never rests on color alone: starred is a filled star, not starred is
 * an outline, and the button's name says which.
 */

import Glyph from './Glyph'

/** Filled when `on`. */
export function StarGlyph({
  on,
  className
}: {
  on: boolean
  className?: string
}): React.JSX.Element {
  return (
    <Glyph fill={on ? 'currentColor' : 'none'} strokeLinejoin="round" className={className}>
      <path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8L12 3.6Z" />
    </Glyph>
  )
}

/**
 * The button that opens the favorite panel (FavoriteMenu). Its name says
 * whether the item is starred. It is 28px and square beside the title of a
 * sheet, and 32px, `round` and glass beside the friend details bell.
 */
export function FavoriteStarButton({
  on,
  round = false,
  ...button
}: { on: boolean; round?: boolean } & React.ComponentProps<'button'>): React.JSX.Element {
  return (
    <button
      type="button"
      {...button}
      data-favorite-star=""
      data-on={on}
      className={`favorite-star grid shrink-0 place-items-center focus:outline-none focus-visible:ring-[var(--text-dim)] ${
        round
          ? 'glass h-[var(--space-8)] w-[var(--space-8)] rounded-full focus-visible:ring-2'
          : 'h-[28px] w-[28px] rounded-[9px] hover:bg-[var(--surface-hover)] focus-visible:ring-1'
      }`}
    >
      <StarGlyph on={on} className="h-[17px] w-[17px]" />
    </button>
  )
}
