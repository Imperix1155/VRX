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
import type { PersonAction } from '@shared/personActions'
import { PLATFORM_NAMES, type Platform } from '@shared/types'
import { useSignedInAccount } from '../queries/auth'
import { useBlocked } from '../queries/community'
import { useFriend } from '../queries/friends'
import { usePersonAction } from '../queries/personActions'
import { failureOf } from '../queries/queryClient'
import { onSessionEnd } from '../utils/onSessionEnd'
import {
  PERSON_ACTION_DONE_KEYS,
  PERSON_ACTION_ERROR_KEYS,
  PERSON_ACTION_KEYS
} from '../utils/personActions'
import { reveal } from '../utils/reveal'
import Button from './Button'
import ConfirmDialog from './ConfirmDialog'
import GoToAccountsButton from './GoToAccountsButton'
import RetryButton from './RetryButton'

type Action = Extract<PersonAction, 'unfriend' | 'block' | 'unblock'>

/** Quoted literals keep the locale parity scan aware of these keys. */
const TITLE_KEYS: Record<Action, string> = {
  unfriend: 'personActions.confirm.title.unfriend',
  block: 'personActions.confirm.title.block',
  unblock: 'personActions.confirm.title.unblock'
}
const BODY_KEYS: Record<Action, string> = {
  unfriend: 'personActions.confirm.body.unfriend',
  block: 'personActions.confirm.body.block',
  unblock: 'personActions.confirm.body.unblock'
}

export default function ProfileActions({
  platform,
  userId,
  name
}: {
  platform: Platform
  userId: string
  name: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState<Action | null>(null)
  const [done, setDone] = useState<Action | null>(null)
  const panelId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const signedIn = useSignedInAccount(platform) !== null
  const isFriend = Boolean(useFriend(platform, userId))
  const { data: check, error, refetch } = useBlocked(platform, userId, open)
  const failure = signedIn ? failureOf(check, error) : 'not-authenticated'
  const platformName = PLATFORM_NAMES[platform]

  useEffect(() => {
    // The options sit at the very end of a long profile: bring them into view
    // when they open and again when the buttons replace "Checking…".
    if (open) reveal(panelRef.current)
  }, [open, check, failure])

  let body: React.JSX.Element
  if (failure !== null) {
    body = (
      <div className="flex flex-wrap items-center gap-[var(--space-2)]">
        <p role="alert" className="text-[13px] text-[var(--text-dim)]">
          {t(PERSON_ACTION_ERROR_KEYS[failure], { platform: platformName })}
        </p>
        {failure === 'not-authenticated' ? (
          // Signing in again happens in Accounts; another check would fail the same way.
          <GoToAccountsButton />
        ) : (
          <RetryButton onRetry={() => void refetch()} />
        )}
      </div>
    )
  } else if (!check?.ok) {
    body = (
      <p role="status" className="text-[13px] text-[var(--text-dim)]">
        {t('profile.actions.checking')}
      </p>
    )
  } else {
    const actions: Action[] = [
      // ChilloutVR's list takes a moment to follow an Unfriend.
      ...(isFriend && done !== 'unfriend' ? (['unfriend'] as const) : []),
      ...(check.blocked !== true ? (['block'] as const) : []),
      ...(check.blocked !== false ? (['unblock'] as const) : [])
    ]
    body = (
      <>
        <div className="flex flex-wrap gap-[var(--space-2)]">
          {actions.map((action) => (
            <Button
              key={action}
              look={action === 'unblock' ? 'confirm' : 'danger'}
              data-person-action={action}
              onClick={() => {
                setDone(null)
                setConfirming(action)
              }}
            >
              {t(PERSON_ACTION_KEYS[action])}
            </Button>
          ))}
        </div>
        {check.blocked === null ? (
          <p className="text-xs text-[var(--text-dim)]">{t('profile.actions.unknownBlock')}</p>
        ) : null}
      </>
    )
  }

  return (
    <div className="flex flex-col gap-[var(--space-2)] border-t border-[var(--border)] pt-[var(--space-3)]">
      <div>
        <Button
          look="strong"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            setDone(null)
            setOpen(!open)
          }}
        >
          {/* Nobody to unfriend: the button names blocking only. */}
          {t(
            isFriend
              ? open
                ? 'profile.actions.hide'
                : 'profile.actions.show'
              : open
                ? 'profile.actions.hideBlock'
                : 'profile.actions.showBlock'
          )}
        </Button>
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
                {t(PERSON_ACTION_DONE_KEYS[done], { platform: platformName })}
              </p>
            ) : null}
            {body}
          </>
        ) : null}
      </div>
      {confirming !== null ? (
        <ConfirmAction
          platform={platform}
          userId={userId}
          name={name}
          action={confirming}
          onClose={() => setConfirming(null)}
          onDone={() => {
            setConfirming(null)
            setDone(confirming)
          }}
        />
      ) : null}
    </div>
  )
}

function ConfirmAction({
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
  action: Action
  onClose: () => void
  onDone: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { sending, failure, send } = usePersonAction(platform, userId)
  const busy = sending !== null
  const bodyId = useId()
  const platformName = PLATFORM_NAMES[platform]

  // An account change closes the dialog: the review was for the old account.
  useEffect(
    () =>
      onSessionEnd((ended) => {
        if (ended === platform) onClose()
      }),
    [platform, onClose]
  )

  return (
    <ConfirmDialog
      title={t(TITLE_KEYS[action], { name })}
      platform={platform}
      alert
      describedBy={bodyId}
      busy={busy}
      onCancel={onClose}
      action={
        <Button
          look={action === 'unblock' ? 'confirm' : 'danger'}
          size="large"
          aria-disabled={busy || undefined}
          onClick={() => send(action, onDone)}
        >
          {t(busy ? 'common.sending' : PERSON_ACTION_KEYS[action])}
        </Button>
      }
    >
      <p id={bodyId} className="text-sm text-[var(--text-dim)]">
        {t(BODY_KEYS[action], { platform: platformName })}
      </p>
      {failure !== null ? (
        <p role="alert" className="text-[13px] text-[var(--error)]">
          {t(PERSON_ACTION_ERROR_KEYS[failure], { platform: platformName })}
        </p>
      ) : null}
    </ConfirmDialog>
  )
}
