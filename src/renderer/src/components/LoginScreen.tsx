import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PLATFORM_NAMES, PLATFORMS, type Platform } from '@shared/types'
import { useAuthFlow, type AuthFlow } from '../hooks/useAuthFlow'
import { useAuthStatus } from '../queries/auth'
import { ACCOUNT_CARD_CONFIG } from '../utils/accountCard'
import { readLastLoginPlatform } from '../utils/lastLoginPlatform'
import SegmentedControl from './SegmentedControl'
import SignInForm from './auth/SignInForm'
import FinePrint from './FinePrint'
import Wordmark from './Wordmark'

/**
 * The sign-in screen: one tab per platform over the one sign-in form, shown
 * while neither platform is signed in.
 *
 * The tabs are the shared segmented control with the platform's color on its
 * word (DESIGN.md §9.1), never a filled block. The screen opens on the platform
 * signed in to last, so neither one is always first; on a platform that just
 * signed the user out; or on VRChat when its saved session needs a fresh code,
 * right at the code prompt (Back leads to a full sign-in).
 *
 * Each tab has its own form. Nothing typed carries over to the other platform
 * or waits behind its tab: leaving one empties it.
 */

const PLATFORM_TAB_LABEL_KEYS: Record<Platform, string> = {
  vrchat: 'login.tabs.vrchat',
  chilloutvr: 'login.tabs.chilloutvr'
}

// Platform color on the WORD (§9.1), via the AA-verified login-tab tokens
// (raw --vrc fails contrast on the tinted card in both themes; raw --cvr
// fails in light — see the --login-tab-* block in main.css for the numbers).
const PLATFORM_TAB_TEXT_COLORS: Record<Platform, string> = {
  vrchat: 'var(--login-tab-vrc)',
  chilloutvr: 'var(--login-tab-cvr)'
}

// The submit button is a solid block of the platform's color here. Full
// literals only: Tailwind never sees interpolated classes.
const PLATFORM_SUBMIT_CLASS: Record<Platform, string> = {
  vrchat: 'border-[var(--vrc)] bg-[var(--vrc)] text-[var(--text-on-vrc)]',
  // White on --cvr fails AA (2.92:1 dark / 3.77:1 light) — dark ink instead.
  chilloutvr: 'border-[var(--cvr)] bg-[var(--cvr)] text-[var(--text-on-cvr)]'
}
/** Something typed, sent or said on this form that a change of tab would hide. */
function isInUse(flow: AuthFlow): boolean {
  return (
    flow.busy !== null || flow.errorKey !== null || flow.username !== '' || flow.password !== ''
  )
}

export default function LoginScreen(): React.JSX.Element {
  const { t } = useTranslation()
  // A platform that ended the session by itself (refused or expired) is named
  // above the form, so the sign-in screen doesn't appear without a reason.
  const vrcAuth = useAuthStatus('vrchat').data
  const cvrAuth = useAuthStatus('chilloutvr').data
  const endedBoth = vrcAuth?.endedByPlatform === true && cvrAuth?.endedByPlatform === true
  const endedPlatform: Platform | null = vrcAuth?.endedByPlatform
    ? 'vrchat'
    : cvrAuth?.endedByPlatform
      ? 'chilloutvr'
      : null
  const flows = { vrchat: useAuthFlow('vrchat'), chilloutvr: useAuthFlow('chilloutvr') }
  const needsCode = flows.vrchat.pending2fa !== null
  const [platform, setPlatform] = useState<Platform>(() =>
    needsCode ? 'vrchat' : (endedPlatform ?? readLastLoginPlatform())
  )
  // VRChat can also ask while the screen is open: a saved session whose check
  // only now got through. Its tab comes forward unless the other one is in use;
  // the prompt waits on its tab either way.
  const [neededCode, setNeededCode] = useState(needsCode)
  if (needsCode !== neededCode) {
    setNeededCode(needsCode)
    if (needsCode && !isInUse(flows.chilloutvr)) setPlatform('vrchat')
  }
  const flow = flows[platform]
  const config = ACCOUNT_CARD_CONFIG[platform]

  return (
    /* Full-screen centered layout. The body never scrolls (§8), so this
       screen is its own scroller, and the card centers with auto margins
       rather than align-items: a taller card (Japanese copy, an error or the
       2FA prompt in a short window) scrolls instead of losing its bottom. */
    <main className="flex h-screen overflow-y-auto px-[var(--space-4)] py-[var(--space-10)]">
      {/*
        Glass card with the active platform's tint (DESIGN.md §3 / §3A).
        .glass and .tint-vrc/.tint-cvr classes are defined in main.css; all rgba
        values live in :root / [data-theme="light"] token blocks so light-mode
        parity is automatic.
      */}
      <div
        className={`glass glass-layer ${config.tintClass} relative m-auto w-full max-w-sm shrink-0 overflow-hidden p-[var(--space-8)]`}
      >
        {/*
          The .glass::before sheen is defined in CSS.
          This wrapper isolates content above the ::before pseudo-element.
        */}
        <div className="relative">
          <div className="mb-[var(--space-6)] text-center">
            <h1>
              <Wordmark className="inline-flex text-[40px]" />
            </h1>
            <p className="mt-[var(--space-1)] text-[11px] tracking-[0.5px] text-[var(--text-faint)]">
              {t('login.subtitle')}
            </p>
            {endedPlatform !== null ? (
              <p
                role="status"
                data-signed-out-notice={endedPlatform}
                className="mt-[var(--space-4)] text-[13px] leading-snug text-[var(--text)]"
              >
                {/* The non-color cue (R2): a warning glyph before the words. */}
                <span aria-hidden="true" className="mr-[var(--space-1)] text-[var(--error)]">
                  ⚠
                </span>
                {endedBoth
                  ? t('login.signedOutByBoth', {
                      vrchat: PLATFORM_NAMES.vrchat,
                      chilloutvr: PLATFORM_NAMES.chilloutvr
                    })
                  : t('login.signedOutByPlatform', {
                      platform: PLATFORM_NAMES[endedPlatform]
                    })}
              </p>
            ) : null}
          </div>

          {/* Platform tabs — radiogroup + roving tabindex (the house pattern) */}
          <div className="mb-[var(--space-6)]">
            <SegmentedControl
              values={PLATFORMS}
              active={platform}
              labelKeys={PLATFORM_TAB_LABEL_KEYS}
              textColors={PLATFORM_TAB_TEXT_COLORS}
              ariaLabel={t('login.tabs.aria')}
              onChange={(next) => {
                if (next === platform) return
                flow.reset()
                setPlatform(next)
              }}
              // A request on its way would land on a tab nobody sees, and a code
              // prompt holds a sign-in that already started. Back unlocks it.
              disabled={flow.busy !== null || flow.pending2fa !== null}
            />
          </div>

          <SignInForm
            key={platform}
            platform={platform}
            flow={flow}
            submitKey="login.signIn"
            sendingKey="login.signingIn"
            submitClass={PLATFORM_SUBMIT_CLASS[platform]}
          />

          {/* One short line; the storage details are behind Show more, as in
              the welcome setup (simple by default, more on demand). */}
          <div className="mt-[var(--space-6)] flex justify-center">
            <FinePrint
              centered
              summary={t(
                platform === 'vrchat'
                  ? 'login.disclaimerShortVrchat'
                  : 'login.disclaimerShortChilloutvr'
              )}
              full={t(
                platform === 'vrchat' ? 'login.disclaimerVrchat' : 'login.disclaimerChilloutvr'
              )}
            />
          </div>
          {/* Names both platforms in one line on either tab (equal weight). */}
          <p className="mt-[var(--space-2)] text-center text-xs text-[var(--text-dim)]">
            {t('shell.unofficialNotice')}
          </p>
        </div>
      </div>
    </main>
  )
}
