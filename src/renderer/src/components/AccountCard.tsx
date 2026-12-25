import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { PLATFORM_NAMES, type Platform } from '@shared/types'
import { authStatusQueryKey, useAuthStatus } from '../queries/auth'
import { EMPTY_ROSTER_PLACEHOLDER, friendsQueryKey } from '../queries/friends'
import { persistQueryCacheNow } from '../queries/cache'
import { ACCOUNT_CARD_CONFIG } from '../utils/accountCard'
import { useAuthFlow } from '../hooks/useAuthFlow'
import ErrorBanner from './auth/ErrorBanner'
import SignInForm from './auth/SignInForm'
import OwnProfileDialog from './OwnProfileDialog'

const ACCOUNT_BUTTON =
  'rounded-control border border-[var(--border)] px-[var(--space-4)] py-[var(--space-2)] text-sm text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-50 aria-disabled:opacity-50 motion-safe:transition-colors'

/**
 * Sign out asks once, in place, starting on Cancel: it ends the session, and
 * signing back in needs the password again.
 */
function SignOutQuestion({
  question,
  busy,
  held,
  onConfirm,
  onCancel
}: {
  question: string
  /** Signing out now. */
  busy: boolean
  /** Sign out waits, as the button it replaced does (a code is being sent). */
  held: boolean
  onConfirm: () => void
  onCancel: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    cancelRef.current?.focus()
  }, [])
  return (
    <div
      role="group"
      aria-label={question}
      // Escape answers "no", like the app's other in-place questions.
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || busy) return
        event.stopPropagation()
        onCancel()
      }}
      className="flex basis-full flex-wrap items-center gap-x-[var(--space-3)] gap-y-[var(--space-2)]"
    >
      <p className="min-w-0 flex-1 basis-[10rem] text-sm text-[var(--text)]">{question}</p>
      <div className="flex shrink-0 gap-[var(--space-2)]">
        {/* Not `disabled`: a disabled button drops keyboard focus. */}
        <button
          type="button"
          onClick={() => {
            if (!busy && !held) onConfirm()
          }}
          aria-disabled={busy || held || undefined}
          className={ACCOUNT_BUTTON}
        >
          {busy ? t('settings.accounts.disconnecting') : t('settings.accounts.signOut')}
        </button>
        <button
          ref={cancelRef}
          type="button"
          onClick={() => {
            if (!busy) onCancel()
          }}
          aria-disabled={busy || undefined}
          className={ACCOUNT_BUTTON}
        >
          {t('settings.accounts.cancel')}
        </button>
      </div>
    </div>
  )
}

export default function AccountCard({
  platform,
  profileEditing = false
}: {
  platform: Platform
  /** Settings → Accounts offers Edit profile; the welcome setup keeps to signing in. */
  profileEditing?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data: authStatus, isPending, isError } = useAuthStatus(platform)
  const config = ACCOUNT_CARD_CONFIG[platform]

  const [isDisconnecting, setIsDisconnecting] = useState(false)
  const [isRetrying, setIsRetrying] = useState(false)
  const [editingProfile, setEditingProfile] = useState(false)
  const [profileSaved, setProfileSaved] = useState(false)
  const [confirmingSignOut, setConfirmingSignOut] = useState(false)
  // Whichever Sign out button shows; focus goes back to it after the question.
  const signOutRef = useRef<HTMLButtonElement>(null)
  const returnFocusToSignOut = useRef(false)
  useEffect(() => {
    if (confirmingSignOut || !returnFocusToSignOut.current) return
    returnFocusToSignOut.current = false
    signOutRef.current?.focus()
  }, [confirmingSignOut])

  const flow = useAuthFlow(platform)

  // The question, Edit profile and the "Profile saved" line belong to the
  // sign-in they came from: any change closes them, so none comes back on its
  // own after signing in again, as the same account or another.
  const signOutContext = `${isError}:${authStatus?.state}:${authStatus?.accountId}:${flow.pending2fa === null}`
  const [questionContext, setQuestionContext] = useState(signOutContext)
  if (questionContext !== signOutContext) {
    setQuestionContext(signOutContext)
    setConfirmingSignOut(false)
    setEditingProfile(false)
    setProfileSaved(false)
  }

  async function handleDisconnect(): Promise<void> {
    flow.setErrorKey(null)
    setIsDisconnecting(true)
    try {
      await window.vrx.logout({ platform })
      // Settle auth FIRST (flips useFriends' enabled gate off), THEN empty the
      // platform's mounted roster without removing its observer. Logout means
      // the data must GO (a later login may be a different account), not refetch.
      await queryClient.invalidateQueries({ queryKey: authStatusQueryKey(platform) })
      queryClient.setQueryData(friendsQueryKey(platform), [], EMPTY_ROSTER_PLACEHOLDER)
      persistQueryCacheNow(queryClient)
    } catch {
      flow.setErrorKey('settings.accounts.error.disconnect')
    } finally {
      setIsDisconnecting(false)
    }
  }

  async function handleRetry(): Promise<void> {
    flow.setErrorKey(null)
    setIsRetrying(true)
    try {
      // Refetch the auth status; on recovery the card settles back to its
      // connected (or unauthenticated) rendering by itself.
      await queryClient.invalidateQueries({ queryKey: authStatusQueryKey(platform) })
    } finally {
      setIsRetrying(false)
    }
  }

  // Asks in place of the button, wherever the card shows it.
  const held = isRetrying || flow.busy !== null
  const signOut = confirmingSignOut ? (
    <SignOutQuestion
      question={t('settings.accounts.signOutConfirm', { platform: PLATFORM_NAMES[platform] })}
      busy={isDisconnecting}
      held={held}
      onConfirm={() => {
        returnFocusToSignOut.current = true
        void handleDisconnect().finally(() => setConfirmingSignOut(false))
      }}
      onCancel={() => {
        returnFocusToSignOut.current = true
        setConfirmingSignOut(false)
      }}
    />
  ) : (
    <button
      ref={signOutRef}
      type="button"
      onClick={() => setConfirmingSignOut(true)}
      disabled={held}
      className={ACCOUNT_BUTTON}
    >
      {t('settings.accounts.signOut')}
    </button>
  )

  const isConnected = !isError && authStatus?.state === 'authenticated'
  // `error` = the platform couldn't be reached / its reply couldn't be read
  // (VRX-201) — the session may be alive, so NEVER show the Connect form here
  // (re-entering credentials would create a duplicate session). Quiet banner +
  // Retry + Sign out instead; identical path for both platforms.
  const isUnreachable = isError || authStatus?.state === 'error'
  // Both cards hold the same controls (Password, Connect, Sign out…), so each
  // is a group named by its platform.
  const nameId = useId()

  return (
    <div
      role="group"
      aria-labelledby={nameId}
      className={`glass glass-layer ${config.tintClass} relative overflow-hidden p-[var(--space-6)]`}
    >
      {/* The name lines up with the status and buttons below it. A future
          platform logo would go in front of it; do not restore PlatformGlyph. */}
      <div className="relative flex items-center gap-[var(--space-3)]">
        <p id={nameId} className="text-sm font-medium text-[var(--text)]">
          {PLATFORM_NAMES[platform]}
        </p>
      </div>

      {isPending ? (
        <p role="status" className="mt-[var(--space-4)] text-sm text-[var(--text-dim)]">
          {t('boot.connecting')}
        </p>
      ) : isConnected ? (
        <div className="relative mt-[var(--space-4)]">
          {/* Wraps the button under the name in a narrow card instead of
              squeezing "Connected as …" into a tall column. */}
          <div className="flex flex-wrap items-center justify-between gap-x-[var(--space-4)] gap-y-[var(--space-3)]">
            <p className="flex items-center gap-[var(--space-2)] text-sm text-[var(--text)]">
              <span aria-hidden="true">✓</span>
              <span>
                {t('settings.accounts.connectedAs', { name: authStatus.displayName ?? '' })}
              </span>
            </p>
            {/* With Edit profile: its own row, each button growing to fill it, one
                line in English, two full-width lines where words are longer (Japanese).
                Sign out's question takes the row's place until it is answered. */}
            {profileEditing && !confirmingSignOut ? (
              <div className="flex basis-full flex-wrap gap-[var(--space-2)] *:flex-auto *:whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => {
                    setProfileSaved(false)
                    setEditingProfile(true)
                  }}
                  className={ACCOUNT_BUTTON}
                >
                  {t('settings.accounts.profile.edit')}
                </button>
                {signOut}
              </div>
            ) : (
              signOut
            )}
          </div>
          <p role="status" className="text-xs text-[var(--text-dim)]">
            {profileSaved ? (
              <span className="mt-[var(--space-2)] block">
                <span aria-hidden="true">✓ </span>
                {t('settings.accounts.profile.saved', { platform: PLATFORM_NAMES[platform] })}
              </span>
            ) : null}
          </p>
          <ErrorBanner errorKey={flow.errorKey} className="mt-[var(--space-3)]" />
          {profileEditing && editingProfile && (
            <OwnProfileDialog
              platform={platform}
              onClose={() => setEditingProfile(false)}
              onSaved={() => {
                setEditingProfile(false)
                setProfileSaved(true)
              }}
            />
          )}
        </div>
      ) : isUnreachable ? (
        <div className="relative mt-[var(--space-4)]">
          <p
            className="flex items-center gap-[var(--space-2)] text-sm text-[var(--text-dim)]"
            role="status"
          >
            <span aria-hidden="true">⚠</span>
            <span>
              {t('settings.accounts.unreachable', { platform: PLATFORM_NAMES[platform] })}
            </span>
          </p>
          <div className="mt-[var(--space-3)] flex items-center gap-[var(--space-3)]">
            {confirmingSignOut ? null : (
              <button
                type="button"
                onClick={() => void handleRetry()}
                disabled={isRetrying}
                className={ACCOUNT_BUTTON}
              >
                {t(isRetrying ? 'settings.accounts.retrying' : 'common.retry')}
              </button>
            )}
            {signOut}
          </div>
          <ErrorBanner errorKey={flow.errorKey} className="mt-[var(--space-3)]" />
        </div>
      ) : (
        <>
          <SignInForm
            platform={platform}
            flow={flow}
            submitKey="settings.accounts.connect"
            sendingKey="settings.accounts.connecting"
            submitClass={`self-start ${config.actionClass}`}
            className="relative mt-[var(--space-4)]"
            locked={isDisconnecting}
          />
          {/* A saved session that needs a fresh code stays saved (and asks again
              every launch) until it is verified or signed out, so it gets the
              same Sign out as the other saved-session states. */}
          {authStatus?.state === 'needs-2fa' && flow.pending2fa !== null ? (
            <div className="relative mt-[var(--space-3)]">{signOut}</div>
          ) : null}
        </>
      )}
    </div>
  )
}
