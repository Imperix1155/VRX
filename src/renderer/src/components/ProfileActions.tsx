/**
 * Unfriend, Block and Unblock at the foot of a full profile (owner,
 * 2026-11-01). Simple by default: one quiet "Unfriend or block" button. Its
 * press reads whether the person is blocked (one request), then shows only the
 * actions that apply. Every action opens a true modal that names the person
 * and the platform, focuses Cancel, and sends one change for one person. Both
 * platforms show the same layout, words and order.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RelationshipResult, SocialAction, SocialActionResult } from '@shared/socialActions'
import { PLATFORM_NAMES, type Platform } from '@shared/types'
import { useSignedInAccount } from '../queries/auth'
import { useRelationship, useSocialAction } from '../queries/community'
import { onSessionEnd } from '../utils/onSessionEnd'
import { reveal } from '../utils/reveal'
import ConfirmDialog from './ConfirmDialog'
import GoToAccountsButton from './GoToAccountsButton'
import RetryButton from './RetryButton'

type ActionFailure = Extract<SocialActionResult, { ok: false }>['reason'] | 'unknown'

/** Quoted literals keep the locale parity scan aware of these keys. */
const ACTION_KEYS: Record<SocialAction, string> = {
  unfriend: 'profile.actions.unfriend',
  block: 'profile.actions.block',
  unblock: 'profile.actions.unblock'
}
const DONE_KEYS: Record<SocialAction, string> = {
  unfriend: 'profile.actions.done.unfriend',
  block: 'profile.actions.done.block',
  unblock: 'profile.actions.done.unblock'
}
const TITLE_KEYS: Record<SocialAction, string> = {
  unfriend: 'profile.actions.confirm.title.unfriend',
  block: 'profile.actions.confirm.title.block',
  unblock: 'profile.actions.confirm.title.unblock'
}
const BODY_KEYS: Record<SocialAction, string> = {
  unfriend: 'profile.actions.confirm.body.unfriend',
  block: 'profile.actions.confirm.body.block',
  unblock: 'profile.actions.confirm.body.unblock'
}
const ERROR_KEYS: Record<ActionFailure, string> = {
  'not-authenticated': 'profile.actions.error.not-authenticated',
  'rate-limited': 'profile.actions.error.rate-limited',
  unavailable: 'profile.actions.error.unavailable',
  'unknown-person': 'profile.actions.error.unknown-person',
  'not-friend': 'profile.actions.error.not-friend',
  busy: 'profile.actions.error.busy',
  'not-connected': 'profile.actions.error.not-connected',
  unknown: 'profile.actions.error.unknown'
}

const QUIET_BUTTON =
  'rounded-control px-[var(--space-3)] py-[var(--space-2)] text-[12px] font-semibold text-[var(--text)] bg-[var(--control-fill)] hover:bg-[var(--control-fill-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-colors disabled:pointer-events-none disabled:opacity-50'
/** Unfriend and Block change something the user may not get back alone. */
const DESTRUCTIVE_STYLE: React.CSSProperties = {
  borderColor: 'color-mix(in srgb, var(--error) var(--pill-edge-strong), transparent)',
  background: 'color-mix(in srgb, var(--error) var(--pill-tint), transparent)',
  color: 'var(--error)'
}

export default function ProfileActions({
  platform,
  userId,
  name,
  notFriend = false,
  panelOpen = true
}: {
  platform: Platform
  userId: string
  name: string
  /** Someone who is not a friend: there is nothing to unfriend, so the toggle
   *  names blocking only. */
  notFriend?: boolean
  /** False while the drawer or sheet holding the profile is closed. */
  panelOpen?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState<SocialAction | null>(null)
  // The dialog sits outside the panel, so it would outlive it. Friend details
  // close on their own when the friend leaves the list; the question goes too.
  if (confirming !== null && !panelOpen) setConfirming(null)
  const [done, setDone] = useState<SocialAction | null>(null)
  // "✓ Unfriended" belongs to this visit; a later open of the same person
  // (friends again, say) starts without it.
  if (done !== null && !panelOpen) setDone(null)
  const panelId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const relationship = useRelationship(platform, userId, open)
  const signedIn = useSignedInAccount(platform) !== null
  const platformName = PLATFORM_NAMES[platform]
  const result: RelationshipResult | undefined = signedIn
    ? relationship.data
    : { ok: false, reason: 'not-authenticated' }
  const shown = !open
    ? 'closed'
    : result === undefined
      ? 'checking'
      : result.ok
        ? 'actions'
        : 'error'

  useEffect(() => {
    // The options sit at the very end of a long profile: bring them into view
    // when they open and again when the buttons replace "Checking…".
    if (shown !== 'closed') reveal(panelRef.current)
  }, [shown])

  let body: React.JSX.Element | null = null
  if (open) {
    if (result === undefined && !relationship.isError) {
      body = (
        <p role="status" className="text-[13px] text-[var(--text-dim)]">
          {t('profile.actions.checking')}
        </p>
      )
    } else if (result === undefined || !result.ok) {
      body = (
        <div className="flex flex-wrap items-center gap-[var(--space-2)]">
          <p role="alert" className="text-[13px] text-[var(--text-dim)]">
            {result?.ok === false && result.reason !== 'unavailable'
              ? t(ERROR_KEYS[result.reason], { platform: platformName })
              : t('profile.actions.checkError')}
          </p>
          {result?.ok === false && result.reason === 'not-authenticated' ? (
            // Signing in again happens in Accounts; another check would fail the same way.
            <GoToAccountsButton />
          ) : (
            <RetryButton onRetry={() => void relationship.refetch()} />
          )}
        </div>
      )
    } else {
      const { isFriend, blocked } = result.relationship
      const actions: SocialAction[] = [
        ...(isFriend ? (['unfriend'] as const) : []),
        ...(blocked !== true ? (['block'] as const) : []),
        ...(blocked !== false ? (['unblock'] as const) : [])
      ]
      body = (
        <>
          <div className="flex flex-wrap gap-[var(--space-2)]">
            {actions.map((action) => (
              <button
                key={action}
                type="button"
                data-social-action={action}
                onClick={() => {
                  setDone(null)
                  setConfirming(action)
                }}
                className={`${QUIET_BUTTON} border`}
                style={action === 'unblock' ? { borderColor: 'var(--border)' } : DESTRUCTIVE_STYLE}
              >
                {t(ACTION_KEYS[action])}
              </button>
            ))}
          </div>
          {blocked === null ? (
            <p className="text-xs text-[var(--text-dim)]">{t('profile.actions.unknownBlock')}</p>
          ) : null}
        </>
      )
    }
  }

  return (
    <div className="flex flex-col gap-[var(--space-2)] border-t border-[var(--border)] pt-[var(--space-3)]">
      <div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
          className={QUIET_BUTTON}
        >
          {t(
            notFriend
              ? open
                ? 'profile.actions.hideBlock'
                : 'profile.actions.showBlock'
              : open
                ? 'profile.actions.hide'
                : 'profile.actions.show'
          )}
        </button>
      </div>
      <div
        id={panelId}
        ref={panelRef}
        hidden={!open}
        className="flex flex-col gap-[var(--space-2)]"
      >
        {open ? (
          <>
            <p className="text-xs text-[var(--text-dim)]">
              {t('profile.actions.hint', { platform: platformName })}
            </p>
            {done !== null ? (
              <p role="status" className="text-[13px] text-[var(--text)]">
                <span aria-hidden="true">✓ </span>
                {t(DONE_KEYS[done], { platform: platformName })}
              </p>
            ) : null}
            {body}
          </>
        ) : null}
      </div>
      {confirming !== null ? (
        <SocialConfirmDialog
          platform={platform}
          userId={userId}
          name={name}
          action={confirming}
          onClose={() => setConfirming(null)}
          onDone={(action) => {
            setConfirming(null)
            setDone(action)
          }}
        />
      ) : null}
    </div>
  )
}

function SocialConfirmDialog({
  platform,
  userId,
  name,
  action,
  onClose,
  onDone
}: {
  platform: Platform
  userId: string
  name: string
  action: SocialAction
  onClose: () => void
  onDone: (action: SocialAction) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const send = useSocialAction()
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<ActionFailure | null>(null)
  // False once the dialog has closed. Only an account change or the friend
  // details around it closing can close it while it sends.
  const openRef = useRef(true)
  const bodyId = useId()
  const platformName = PLATFORM_NAMES[platform]

  useEffect(() => {
    openRef.current = true
    return () => {
      openRef.current = false
    }
  }, [])

  // An account change closes the dialog: the review was for the old account.
  useEffect(
    () =>
      onSessionEnd((ended) => {
        if (ended === platform) onClose()
      }),
    [platform, onClose]
  )

  const confirm = async (): Promise<void> => {
    if (pending) return
    setPending(true)
    setFailure(null)
    try {
      const result = await send(platform, userId, action)
      // The dialog closed while it sent: this answer is for a question that's
      // gone, and must not close a confirmation opened since.
      if (!openRef.current) return
      if (result.ok) {
        // Still sending until this answer's render closes the dialog, so a
        // press in between can't send the change a second time.
        onDone(action)
        return
      }
      setFailure(result.reason)
    } catch {
      setFailure('unknown')
    }
    setPending(false)
  }

  return (
    <ConfirmDialog
      title={t(TITLE_KEYS[action], { name })}
      platform={platform}
      alert
      describedBy={bodyId}
      busy={pending}
      onCancel={onClose}
      action={
        <button
          type="button"
          aria-disabled={pending || undefined}
          onClick={() => void confirm()}
          className="rounded-control border px-[var(--space-4)] py-[var(--space-2)] text-sm font-semibold hover:brightness-110 active:brightness-95 focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-[filter] aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:brightness-100 aria-disabled:active:brightness-100"
          style={
            action === 'unblock'
              ? {
                  borderColor: 'var(--border)',
                  background: 'var(--control-fill)',
                  color: 'var(--text)'
                }
              : DESTRUCTIVE_STYLE
          }
        >
          {pending ? t('common.sending') : t(ACTION_KEYS[action])}
        </button>
      }
    >
      <p id={bodyId} className="text-sm text-[var(--text-dim)]">
        {t(BODY_KEYS[action], { platform: platformName })}
      </p>
      {failure !== null ? (
        <p role="alert" className="text-[13px] text-[var(--error)]">
          {t(ERROR_KEYS[failure], { platform: platformName })}
        </p>
      ) : null}
    </ConfirmDialog>
  )
}
