import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import Glyph from './Glyph'
import RetryButton from './RetryButton'
import type { SetWorldRatingFailure, WorldRatingValue } from '@shared/worldRating'
import { useWorldRating } from '../queries/worldRating'

/** A failed press says so, then the line goes away on its own. */
export const WORLD_RATING_ERROR_MS = 8_000

const FAILURE_KEYS: Readonly<Record<SetWorldRatingFailure, string>> = {
  cooldown: 'explore.rating.failed.cooldown',
  'rate-limited': 'explore.rating.failed.rate-limited',
  failed: 'explore.rating.failed.failed',
  'not-authenticated': 'explore.rating.failed.not-authenticated',
  'unknown-world': 'explore.rating.failed.unknown-world',
  stale: 'explore.rating.failed.stale',
  'not-vrchat': 'explore.rating.failed.not-vrchat'
}

const BUTTON =
  'inline-flex items-center gap-[var(--space-1)] rounded-[10px] border px-[var(--space-3)] py-[var(--space-1)] text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] aria-disabled:cursor-default aria-disabled:text-[var(--text-faint)]'

function Thumb({ down }: { down?: boolean }): React.JSX.Element {
  return (
    <Glyph
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`h-[14px] w-[14px] ${down ? 'rotate-180' : ''}`}
    >
      <path d="M8 10v9H5.5A1.5 1.5 0 0 1 4 17.5v-6A1.5 1.5 0 0 1 5.5 10H8Z" />
      <path d="M8 10.5 11.2 4.6A1.8 1.8 0 0 1 14.4 6l-.7 4H18a2 2 0 0 1 2 2.3l-.8 5.2A2 2 0 0 1 17.2 19H8" />
    </Glyph>
  )
}

export interface WorldRatingControlProps {
  /** Main's Explore reference. The only world identity sent to main. */
  worldRef: string
  worldName: string
}

/**
 * Like and Dislike for the signed-in user's own VRChat rating. Hidden for
 * ChilloutVR, which has no world rating. Pressing the active choice clears it.
 */
export default function WorldRatingControl({
  worldRef,
  worldName
}: WorldRatingControlProps): React.JSX.Element {
  const { t } = useTranslation()
  const { signedIn, value, reading, saving, readFailure, pressFailure, ...rating } =
    useWorldRating(worldRef)
  const { forgetPress } = rating
  const group = useRef<HTMLDivElement>(null)
  const disabled = value === undefined || saving
  // Reading again can only help when the platform did not answer or asked
  // for a pause. Signing in again or refreshing the world is another step.
  const canRetryRead = readFailure === 'failed' || readFailure === 'rate-limited'

  useEffect(() => {
    if (pressFailure === null) return
    const timer = window.setTimeout(forgetPress, WORLD_RATING_ERROR_MS)
    return () => window.clearTimeout(timer)
  }, [pressFailure, forgetPress])

  function press(choice: WorldRatingValue): void {
    if (!disabled) rating.press(value === choice ? null : choice)
  }

  /** One press, one new read. */
  function retryRead(): void {
    rating.readAgain()
    // "Retry" leaves the screen while the read runs. Keyboard focus moves
    // to the two choices, so it is not dropped to the page behind the sheet.
    group.current?.focus({ preventScroll: true })
  }

  const hint = !signedIn
    ? t('explore.rating.signedOut')
    : reading
      ? t('explore.rating.loading')
      : saving
        ? t('explore.rating.saving')
        : null
  const alertText =
    pressFailure !== null
      ? t(FAILURE_KEYS[pressFailure])
      : readFailure === 'failed'
        ? t('explore.rating.loadFailed')
        : readFailure !== null
          ? t(FAILURE_KEYS[readFailure])
          : null

  return (
    <div>
      <div
        ref={group}
        tabIndex={-1}
        role="group"
        aria-label={t('explore.rating.group')}
        className="flex flex-wrap gap-[var(--space-2)] focus:outline-none"
      >
        <RateButton
          label={value === 'like' ? t('explore.rating.liked') : t('explore.rating.like')}
          pressed={value === 'like'}
          disabled={disabled}
          ariaLabel={
            value === 'like'
              ? t('explore.rating.likedAria', { world: worldName })
              : t('explore.rating.likeAria', { world: worldName })
          }
          onClick={() => press('like')}
        >
          <Thumb />
        </RateButton>
        <RateButton
          label={value === 'dislike' ? t('explore.rating.disliked') : t('explore.rating.dislike')}
          pressed={value === 'dislike'}
          disabled={disabled}
          ariaLabel={
            value === 'dislike'
              ? t('explore.rating.dislikedAria', { world: worldName })
              : t('explore.rating.dislikeAria', { world: worldName })
          }
          onClick={() => press('dislike')}
        >
          <Thumb down />
        </RateButton>
      </div>
      {hint ? (
        // "Loading" and "Saving" are announced. The signed-out line is plain
        // text: it does not change while the sheet is open.
        <p
          role={signedIn ? 'status' : undefined}
          className="mt-[var(--space-1)] text-xs text-[var(--text-dim)]"
        >
          {hint}
        </p>
      ) : null}
      {alertText ? (
        // The error and its "Retry" share one line and wrap when narrow.
        <div className="mt-[var(--space-1)] flex flex-wrap items-center gap-x-[var(--space-1)]">
          <p role="alert" className="text-xs text-[var(--error)]">
            {alertText}
          </p>
          {canRetryRead ? <RetryButton onRetry={retryRead} /> : null}
        </div>
      ) : null}
    </div>
  )
}

function RateButton({
  label,
  pressed,
  disabled,
  ariaLabel,
  onClick,
  children
}: {
  label: string
  pressed: boolean
  disabled: boolean
  ariaLabel: string
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      // Not `disabled`: a disabled button drops keyboard focus.
      aria-disabled={disabled}
      aria-pressed={pressed}
      aria-label={ariaLabel}
      onClick={onClick}
      className={`${BUTTON} ${
        pressed
          ? 'border-[var(--text)] bg-[var(--control-fill-hover)] text-[var(--text)]'
          : 'border-[var(--border)] bg-[var(--control-fill)] text-[var(--text)] hover:bg-[var(--control-fill-hover)]'
      }`}
    >
      {children}
      {label}
    </button>
  )
}
