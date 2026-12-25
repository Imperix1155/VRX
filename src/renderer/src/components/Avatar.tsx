/**
 * Avatar disc — main-fetched data URL with the initial placeholder retained for
 * loading/failure, wrapped in the status-color ring (VRX-48, DESIGN.md §9.1).
 * Extracted from FriendsList.tsx (VRX-69) so the friend drawer can reuse it
 * without a FriendsList ⇄ FriendDrawer import cycle.
 *
 * The `row` variant (42px) carries the corner status badge — an empty
 * status-color dot (VRX-69 retired the svg glyph; the aria-label + the
 * drawer's written status band are the non-color signifiers now). The
 * `drawer` variant is 64px with NO badge (owner spec, VRX-69). The `small`
 * variant (24px, VRX-250 sheet chips) scales the ring and badge proportionally.
 * Offline stays badge-less.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Friend } from '@shared/types'
import { ringFor } from '../utils/statusRing'
import { useAvatar } from '../hooks/useAvatar'
import { initialOf } from '../utils/initialOf'

export function Avatar({
  friend,
  mergedWith,
  variant = 'row',
  ariaLabel
}: {
  friend: Friend
  /** Optional opposite-platform identity whose picture shares this avatar.
   * Status, badge, ring, and accessible name still come only from `friend`. */
  mergedWith?: Friend
  variant?: 'row' | 'drawer' | 'small'
  /** Accessible-name override (VRX-210: the join dialog names each avatar by
   *  PERSON, not status). Defaults to the status ring's label everywhere else. */
  ariaLabel?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const ring = ringFor(friend)
  const initial = initialOf(friend.displayName)
  const avatarRef = useRef<HTMLSpanElement>(null)
  const dataUrl = useAvatar(friend.avatarUrl, avatarRef, 'avatar')
  const mergedDataUrl = useAvatar(mergedWith?.avatarUrl ?? null, avatarRef, 'avatar')
  const [failedImageKey, setFailedImageKey] = useState<string | null>(null)
  const [failedMergedImageKey, setFailedMergedImageKey] = useState<string | null>(null)
  const imageKey = dataUrl ? `${friend.avatarUrl ?? ''}\u0000${dataUrl}` : null
  const mergedImageKey = mergedDataUrl
    ? `${mergedWith?.avatarUrl ?? ''}\u0000${mergedDataUrl}`
    : null
  const isDrawer = variant === 'drawer'
  const isSmall = variant === 'small'
  const sizeClass = isDrawer
    ? 'h-[64px] w-[64px]'
    : isSmall
      ? 'h-[24px] w-[24px]'
      : 'h-[42px] w-[42px]'
  const ringWidth = isDrawer ? 2.5 : isSmall ? 1.5 : 2.5
  const initialClass = isDrawer ? 'text-xl' : isSmall ? 'text-[10px]' : 'text-sm'
  const badgeSize = isSmall ? 'h-[9px] w-[9px]' : 'h-[16px] w-[16px]'
  // The presence ring sits on its own layer, so High Contrast keeps the ring's
  // hue (see main.css) and still adjusts the picture and the letter.
  const presenceRing = (
    <span
      aria-hidden="true"
      className="presence-ring pointer-events-none absolute inset-0 rounded-full"
      style={{ boxShadow: `0 0 0 ${ringWidth}px var(${ring.colorVar})` }}
    />
  )

  if (!mergedWith) {
    return (
      <span
        ref={avatarRef}
        role="img"
        aria-label={ariaLabel ?? t(ring.labelKey)}
        className={`relative block shrink-0 ${sizeClass}`}
      >
        {dataUrl && imageKey !== failedImageKey ? (
          <img
            src={dataUrl}
            alt=""
            aria-hidden="true"
            onError={() => setFailedImageKey(imageKey)}
            className={`${sizeClass} rounded-full object-cover`}
          />
        ) : (
          <span
            className={`grid ${sizeClass} place-items-center rounded-full ${initialClass} font-semibold text-[var(--text-dim)] bg-[color-mix(in_srgb,var(--text)_10%,transparent)]`}
          >
            {initial}
          </span>
        )}
        {presenceRing}
        {!isDrawer && friend.presence.state !== 'offline' && (
          <span
            className={`status-badge absolute -right-px -bottom-px grid ${badgeSize} place-items-center rounded-full border-2 border-[var(--bg-base)]`}
            style={{ background: `var(${ring.colorVar})` }}
            aria-hidden="true"
          />
        )}
      </span>
    )
  }

  const friendFace = {
    person: friend,
    dataUrl,
    imageKey,
    failedImageKey,
    fail: () => setFailedImageKey(imageKey)
  }
  const mergedFace = {
    person: mergedWith,
    dataUrl: mergedDataUrl,
    imageKey: mergedImageKey,
    failedImageKey: failedMergedImageKey,
    fail: () => setFailedMergedImageKey(mergedImageKey)
  }
  const vrchatFace = friend.platform === 'vrchat' ? friendFace : mergedFace
  const chilloutvrFace = friend.platform === 'chilloutvr' ? friendFace : mergedFace
  const mergedFaceElement = (
    face: typeof friendFace,
    platform: Friend['platform']
  ): React.JSX.Element => {
    const faceInitial = initialOf(face.person.displayName)
    const isVrchat = platform === 'vrchat'
    return (
      <span
        data-avatar-platform={platform}
        aria-hidden="true"
        className={`absolute inset-0 ${initialClass} font-semibold text-[var(--text-dim)]`}
        style={{
          clipPath: isVrchat
            ? 'polygon(0 0, 100% 0, 100% 100%)'
            : 'polygon(0 0, 0 100%, 100% 100%)',
          background: `color-mix(in srgb, var(${isVrchat ? '--vrc' : '--cvr'}) 18%, var(--bg-base))`
        }}
      >
        {face.dataUrl && face.imageKey !== face.failedImageKey ? (
          <img
            src={face.dataUrl}
            alt=""
            aria-hidden="true"
            onError={face.fail}
            className={`absolute inset-0 ${sizeClass} object-cover`}
          />
        ) : (
          <span
            className="absolute inset-0 grid place-items-center"
            style={{ transform: isVrchat ? 'translate(25%, -25%)' : 'translate(-25%, 25%)' }}
          >
            {faceInitial}
          </span>
        )}
      </span>
    )
  }

  return (
    <span
      ref={avatarRef}
      role="img"
      aria-label={ariaLabel ?? t(ring.labelKey)}
      className={`relative block shrink-0 ${sizeClass}`}
    >
      <span className={`relative block overflow-hidden rounded-full ${sizeClass}`}>
        {mergedFaceElement(vrchatFace, 'vrchat')}
        {mergedFaceElement(chilloutvrFace, 'chilloutvr')}
      </span>
      {presenceRing}
      {!isDrawer && friend.presence.state !== 'offline' && (
        <span
          className={`status-badge absolute -right-px -bottom-px grid ${badgeSize} place-items-center rounded-full border-2 border-[var(--bg-base)]`}
          style={{ background: `var(${ring.colorVar})` }}
          aria-hidden="true"
        />
      )}
    </span>
  )
}
