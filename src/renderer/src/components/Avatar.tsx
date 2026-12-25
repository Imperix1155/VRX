import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { PLATFORMS, type Friend } from '@shared/types'
import { useAvatar } from '../hooks/useAvatar'
import { initialOf } from '../utils/initialOf'
import { ringFor } from '../utils/statusRing'

/** Someone's round picture, or the first letter of their name. `className` is its
 *  size and the letter's. */
export function Face({
  name,
  url,
  className
}: {
  name: string
  url: string | null
  className: string
}): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  const picture = useAvatar(url, ref, 'avatar')
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={`grid shrink-0 place-items-center overflow-hidden rounded-full font-semibold text-[var(--text-dim)] ${picture ? '' : 'bg-[color-mix(in_srgb,var(--text)_10%,transparent)]'} ${className}`}
    >
      {picture ? (
        <img src={picture} alt="" className="h-full w-full object-cover" />
      ) : (
        initialOf(name)
      )}
    </span>
  )
}

/** One account's half of a linked person's picture, cut along the diagonal. */
function Half({ account }: { account: Friend }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  const picture = useAvatar(account.avatarUrl, ref, 'avatar')
  const isVrc = account.platform === 'vrchat'
  return (
    <span
      ref={ref}
      data-avatar-platform={account.platform}
      aria-hidden="true"
      className="absolute inset-0 font-semibold text-[var(--text-dim)]"
      style={{
        clipPath: isVrc ? 'polygon(0 0, 100% 0, 100% 100%)' : 'polygon(0 0, 0 100%, 100% 100%)',
        background: `color-mix(in srgb, var(${isVrc ? '--vrc' : '--cvr'}) 18%, var(--bg-base))`
      }}
    >
      {picture ? (
        <img src={picture} alt="" className="h-full w-full object-cover" />
      ) : (
        <span
          className="grid h-full w-full place-items-center"
          style={{ transform: isVrc ? 'translate(25%, -25%)' : 'translate(-25%, 25%)' }}
        >
          {initialOf(account.displayName)}
        </span>
      )}
    </span>
  )
}

const SIZES = {
  row: { box: 'h-[42px] w-[42px]', letter: 'text-sm', ring: 2.5, dot: 'h-[16px] w-[16px]' },
  small: { box: 'h-[24px] w-[24px]', letter: 'text-[10px]', ring: 1.5, dot: 'h-[9px] w-[9px]' },
  drawer: { box: 'h-[64px] w-[64px]', letter: 'text-xl', ring: 2.5, dot: null }
}

/**
 * A friend's picture in the ring of how they are doing, with a dot in the same color
 * except on the large one and for someone offline (DESIGN.md §5).
 */
export function Avatar({
  friend,
  mergedWith,
  variant = 'row',
  ariaLabel
}: {
  friend: Friend
  /** The same person's other account, which shares the picture. The ring, the dot and
   *  the words stay those of `friend`. */
  mergedWith?: Friend
  variant?: 'row' | 'drawer' | 'small'
  /** Instead of how they are doing. */
  ariaLabel?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const { colorVar, labelKey } = ringFor(friend)
  const { box, letter, ring, dot } = SIZES[variant]
  return (
    <span
      role="img"
      aria-label={ariaLabel ?? t(labelKey)}
      className={`relative block shrink-0 ${box}`}
    >
      {mergedWith === undefined ? (
        <Face name={friend.displayName} url={friend.avatarUrl} className={`${box} ${letter}`} />
      ) : (
        <span className={`relative block overflow-hidden rounded-full ${box} ${letter}`}>
          {PLATFORMS.map((platform) => (
            <Half key={platform} account={friend.platform === platform ? friend : mergedWith} />
          ))}
        </span>
      )}
      {/* On its own layer, so High Contrast keeps the ring's hue (main.css) and
          still adjusts the picture and the letter. */}
      <span
        aria-hidden="true"
        className="presence-ring pointer-events-none absolute inset-0 rounded-full"
        style={{ boxShadow: `0 0 0 ${ring}px var(${colorVar})` }}
      />
      {dot !== null && friend.presence.state !== 'offline' ? (
        <span
          aria-hidden="true"
          className={`status-badge absolute -right-px -bottom-px rounded-full border-2 border-[var(--bg-base)] ${dot}`}
          style={{ background: `var(${colorVar})` }}
        />
      ) : null}
    </span>
  )
}
