import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Glyph from './Glyph'
import type { SetHomeWorldFailure } from '@shared/homeWorld'
import { PLATFORM_NAMES, type Platform } from '@shared/types'
import { useHomeWorld } from '../queries/homeWorld'

const FAILURE_KEYS: Readonly<Record<SetHomeWorldFailure, string>> = {
  cooldown: 'explore.home.failed.cooldown',
  'rate-limited': 'common.slowDown',
  failed: 'explore.home.failed.failed',
  'not-authenticated': 'explore.home.failed.not-authenticated',
  'unknown-world': 'explore.home.failed.unknown-world'
}

/** A small house: the same 1.8 stroke as the navigation icons. */
function IconHome(): React.JSX.Element {
  return (
    <Glyph strokeLinecap="round" strokeLinejoin="round" className="h-[14px] w-[14px]">
      <path d="M4 10.5 12 4l8 6.5" />
      <path d="M6 9v10.5h12V9" />
      <path d="M10 19.5v-5h4v5" />
    </Glyph>
  )
}

const BUTTON =
  'inline-flex items-center gap-[var(--space-1)] rounded-[10px] border border-[var(--border)] bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-1)] text-xs font-semibold text-[var(--text)] hover:bg-[var(--control-fill-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] disabled:cursor-default disabled:text-[var(--text-faint)] aria-disabled:cursor-default aria-disabled:text-[var(--text-faint)]'

export interface HomeWorldControlProps {
  platform: Platform
  /** Main's Explore reference for the world; the only thing sent to main. */
  worldRef: string
  worldId: string
  worldName: string
  /** Shown first on the same line (the platform pill). */
  leading: React.ReactNode
}

/**
 * "Set as home world" for a world sheet. A press asks once ("It replaces the
 * one you have now"), then sends one write through main. After a success the
 * sheet says "Your home world" for the rest of the session.
 */
export default function HomeWorldControl({
  platform,
  worldRef,
  worldId,
  worldName,
  leading
}: HomeWorldControlProps): React.JSX.Element {
  const { t } = useTranslation()
  const { accountId, homeId, saving, saved, failure, press, forget } = useHomeWorld(platform)
  // The account the confirm step was opened for; it closes when that changes.
  const [askedFor, setAskedFor] = useState<string | null>(null)
  const asking = askedFor !== null && askedFor === accountId
  const confirmRef = useRef<HTMLButtonElement>(null)
  const openerRef = useRef<HTMLButtonElement>(null)
  const chipRef = useRef<HTMLSpanElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const returnFocusRef = useRef(false)
  const platformName = PLATFORM_NAMES[platform]
  const isHome = homeId === worldId

  useEffect(() => {
    if (asking) {
      confirmRef.current?.focus()
      returnFocusRef.current = true
    } else if (returnFocusRef.current) {
      // After Cancel or an answer, focus goes back to what replaced the
      // confirm panel, so keyboard and screen-reader users never land on the page.
      // Only when focus is still here (or fell to the page as the panel left):
      // never pull it away from somewhere the user moved on to.
      returnFocusRef.current = false
      const active = document.activeElement
      if (active === null || active === document.body || rootRef.current?.contains(active)) {
        ;(chipRef.current ?? openerRef.current)?.focus()
      }
    }
  }, [asking])

  const control =
    accountId === null ? null : isHome ? (
      <span
        ref={chipRef}
        tabIndex={-1}
        className="inline-flex items-center gap-[var(--space-1)] rounded-[10px] border border-[var(--border)] px-[var(--space-3)] py-[var(--space-1)] text-xs font-semibold text-[var(--text)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-dim)]"
        aria-label={t('explore.home.isHomeAria', { world: worldName, platform: platformName })}
      >
        <IconHome />
        {t('explore.home.isHome')}
      </span>
    ) : asking ? null : (
      <button
        ref={openerRef}
        type="button"
        onClick={() => {
          forget()
          setAskedFor(accountId)
        }}
        aria-label={t('explore.home.setAria', { world: worldName, platform: platformName })}
        className={BUTTON}
      >
        <IconHome />
        {t('explore.home.set')}
      </button>
    )

  return (
    <div ref={rootRef}>
      <div className="flex flex-wrap items-center gap-[var(--space-2)]">
        {leading}
        {control}
      </div>
      {accountId !== null && !isHome && asking ? (
        <div
          role="group"
          aria-label={t('explore.home.confirmAria', { world: worldName })}
          className="mt-[var(--space-2)] flex flex-wrap items-center gap-x-[var(--space-3)] gap-y-[var(--space-2)] rounded-[13px] border border-[var(--border)] bg-[var(--control-fill)] p-[var(--space-3)]"
        >
          <p className="min-w-0 flex-1 basis-[16rem] text-xs text-[var(--text)]">
            {t('explore.home.confirm', { platform: platformName })}
          </p>
          <div className="flex shrink-0 items-center gap-[var(--space-2)]">
            <button
              ref={confirmRef}
              type="button"
              onClick={() => press(worldRef, () => setAskedFor(null))}
              // Not `disabled`: a disabled button drops keyboard focus.
              aria-disabled={saving}
              className={BUTTON}
            >
              <IconHome />
              {saving ? t('explore.home.setting') : t('explore.home.makeHome')}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!saving) setAskedFor(null)
              }}
              aria-disabled={saving}
              className={BUTTON}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : null}
      {accountId === null ? null : (
        <p
          role="status"
          className={`text-xs [&:not(:empty)]:mt-[var(--space-1)] ${
            failure === null ? 'text-[var(--text-dim)]' : 'text-[var(--error)]'
          }`}
        >
          {failure !== null
            ? t(FAILURE_KEYS[failure], { platform: platformName })
            : saved && isHome
              ? t('explore.home.done', { platform: platformName })
              : ''}
        </p>
      )}
    </div>
  )
}
