/**
 * Inbox page (owner, 2026-10-27): invites, invite requests and friend requests
 * the platform sockets delivered while VRX was open, for both platforms alike.
 *
 * Friend requests can be accepted or declined here (owner, 2026-11-01): one
 * press sends one answer, and the row leaves once the platform took it.
 * An invite that named its instance has a Join (owner, 2026-11-11): it opens
 * the game there through the shared join flow, sends nothing to the sender,
 * and the row stays. Hide only takes a row out of VRX and sends nothing.
 * Rows follow the platform filter, carry the platform as a word (PlatformPill)
 * beside its color, and show a known friend's current name and picture. The
 * TopBar owns the heading.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { InboxItem, InboxKind } from '@shared/inbox'
import { PLATFORM_NAMES, PLATFORMS } from '@shared/types'
import { useInbox, dismissInboxItem, clearInbox } from '../queries/inbox'
import { usePersonAction } from '../queries/personActions'
import { useInboxRow } from '../hooks/useInboxRow'
import { useNotConnectedGate } from '../hooks/useNotConnectedGate'
import { useJoinInstance, INVITE_JOIN_TEXT } from '../hooks/useJoinInstance'
import { useFriendsStore } from '../stores/friends'
import { useUiStore } from '../stores/ui'
import { scopeInboxItems } from '../utils/inbox'
import { PERSON_ACTION_DONE_KEYS, PERSON_ACTION_ERROR_KEYS } from '../utils/personActions'
import { Face } from './Avatar'
import Button from './Button'
import FriendRequestButtons from './FriendRequestButtons'
import PlatformPill from './PlatformPill'
import EmptyCard from './EmptyCard'
import LoadFailed from './LoadFailed'
import NotConnectedCard from './NotConnectedCard'
import SmallHeading from './SmallHeading'

const HIDE_ARIA_KEYS: Record<InboxKind, string> = {
  invite: 'inbox.hideInviteAria',
  'invite-request': 'inbox.hideInviteRequestAria',
  'friend-request': 'inbox.hideFriendRequestAria'
}

/** The line above the rows: what a row that left said, or that Hide failed. */
type Notice = { text: string; failed: boolean }

/**
 * What the keyboard is on is about to leave: it goes on from the next row's
 * Hide, the one above, or the help button once the list is empty.
 */
function moveFocusOn(leaving: HTMLElement | null): void {
  if (!leaving?.contains(document.activeElement)) return
  const stops = [...document.querySelectorAll<HTMLElement>('[data-inbox-stop]')]
  const at = stops.findIndex((stop) => leaving.contains(stop))
  ;(stops[at + 1] ?? stops[at - 1])?.focus()
}

export default function InboxView(): React.JSX.Element {
  const { t } = useTranslation()
  const inbox = useInbox()
  const platformFilter = useFriendsStore((s) => s.platformFilter)
  const markInboxSeen = useUiStore((s) => s.markInboxSeen)
  const { isAuthStatusPending, notConnected } = useNotConnectedGate(platformFilter)
  const [helpOpen, setHelpOpen] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const helpId = useId()
  const helpButtonRef = useRef<HTMLButtonElement>(null)

  const items = useMemo(
    () => scopeInboxItems(inbox.data?.items ?? [], platformFilter),
    [inbox.data, platformFilter]
  )

  // Everything on screen counts as seen, per platform.
  useEffect(() => {
    for (const platform of PLATFORMS) {
      const newest = items.find((item) => item.platform === platform)
      if (newest) markInboxSeen(platform, newest.receivedAt)
    }
  }, [items, markInboxSeen])

  const hideAll = async (): Promise<void> => {
    const hidden = await clearInbox([...new Set(items.map((item) => item.platform))])
    setNotice(hidden ? null : { text: t('inbox.hideFailed'), failed: true })
    if (hidden) helpButtonRef.current?.focus()
  }

  if (isAuthStatusPending) {
    return <p className="text-sm text-[var(--text-dim)]">{t('common.loading')}</p>
  }
  if (notConnected) return <NotConnectedCard page="inbox" platform={notConnected} />
  if (inbox.isError && inbox.data === undefined) {
    return <LoadFailed message={t('inbox.loadError')} onRetry={() => void inbox.refetch()} />
  }

  const section = (headingKey: string, rows: InboxItem[]): React.JSX.Element | null =>
    rows.length === 0 ? null : (
      <section aria-label={t(headingKey)} className="flex flex-col gap-[var(--space-2)]">
        <SmallHeading as="h2" className="px-[var(--space-1)]">
          {t(headingKey)}
        </SmallHeading>
        <ul className="flex flex-col gap-[6px]">
          {rows.map((item) => (
            <InboxRow
              // Keyed by sender and kind, which main keeps one row for, so
              // a newer invite that replaces a row keeps its focus.
              key={`${item.platform}:${item.kind}:${item.senderId}`}
              item={item}
              onNotice={setNotice}
            />
          ))}
        </ul>
      </section>
    )

  return (
    <div className="flex flex-col gap-[var(--space-4)]">
      <div className="flex items-center justify-between gap-[var(--space-4)]">
        <p className="text-sm text-[var(--text-dim)]" aria-live="polite">
          {items.length > 0 ? t('inbox.count', { count: items.length }) : null}
        </p>
        <div className="flex shrink-0 items-center gap-[var(--space-2)]">
          {items.length > 0 ? (
            <Button onClick={() => void hideAll()} look="quiet" size="small">
              {t('inbox.hideAll')}
            </Button>
          ) : null}
          <button
            ref={helpButtonRef}
            type="button"
            data-inbox-stop=""
            aria-label={t('inbox.help.label')}
            title={t('inbox.help.label')}
            aria-expanded={helpOpen}
            aria-controls={helpId}
            onClick={() => setHelpOpen((open) => !open)}
            className="glass grid h-[var(--space-8)] w-[var(--space-8)] shrink-0 place-items-center rounded-full text-sm font-semibold text-[var(--text-dim)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]"
          >
            <span aria-hidden="true">?</span>
          </button>
        </div>
      </div>
      <div
        id={helpId}
        hidden={!helpOpen}
        className="glass glass-layer p-[var(--space-4)] text-sm leading-relaxed text-[var(--text-dim)]"
      >
        <p>{t('inbox.help.answer')}</p>
        <p className="mt-[var(--space-2)]">{t('inbox.help.live')}</p>
      </div>
      <p
        role="status"
        className={`text-sm empty:hidden ${
          notice?.failed ? 'text-[var(--error)]' : 'text-[var(--text-dim)]'
        }`}
      >
        {notice?.text}
      </p>
      {items.length === 0 ? (
        <EmptyCard heading={t('inbox.emptyHeading')} hint={t('inbox.emptyHint')} />
      ) : (
        <>
          {section(
            'inbox.invitesHeading',
            items.filter((item) => item.kind !== 'friend-request')
          )}
          {section(
            'inbox.requestsHeading',
            items.filter((item) => item.kind === 'friend-request')
          )}
        </>
      )}
    </div>
  )
}

function InboxRow({
  item,
  onNotice
}: {
  item: InboxItem
  onNotice: (notice: Notice | null) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { platform, kind } = item
  const { name, pictureUrl, action, age } = useInboxRow(item)
  const { sending, failure, send } = usePersonAction(platform, item.senderId)
  const { isJoining, joinInvite, joinInviteFailureFor } = useJoinInstance()
  const rowRef = useRef<HTMLLIElement>(null)
  const joinFeedback = joinInviteFailureFor(item)

  const hide = async (): Promise<void> => {
    const hidden = await dismissInboxItem(platform, item.id)
    onNotice(hidden ? null : { text: t('inbox.hideFailed'), failed: true })
    if (hidden) moveFocusOn(rowRef.current)
  }

  return (
    <li
      ref={rowRef}
      className={`platform-row platform-row--${platform} flex items-center gap-[var(--space-3)] px-[var(--space-4)] py-[var(--space-3)]`}
    >
      <Face name={name} url={pictureUrl} className="h-[36px] w-[36px] text-sm" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-[var(--space-2)]">
          <span className="truncate text-sm font-semibold text-[var(--text)]" title={name}>
            {name}
          </span>
          <PlatformPill platform={platform} className="shrink-0" />
        </div>
        <p className="mt-[var(--space-0-5)] text-xs text-[var(--text-dim)]">
          <span className="break-words">{action}</span>
          <span aria-hidden="true"> · </span>
          <time dateTime={new Date(item.receivedAt).toISOString()}>{age}</time>
        </p>
        {/* Stays mounted, so what a Join or an answer said is announced. */}
        <p
          role="status"
          data-inbox-feedback=""
          className={`mt-[var(--space-0-5)] text-xs empty:hidden ${
            failure === null ? 'text-[var(--text-dim)]' : 'text-[var(--error)]'
          }`}
        >
          {failure !== null
            ? t(PERSON_ACTION_ERROR_KEYS[failure], { platform: PLATFORM_NAMES[platform] })
            : joinFeedback !== null
              ? t(INVITE_JOIN_TEXT[joinFeedback])
              : null}
        </p>
      </div>
      {item.canJoin === true ? (
        // Not `disabled` while a Join runs, so keyboard focus stays.
        <Button
          data-inbox-join=""
          onClick={() => {
            if (!isJoining) void joinInvite(item, name)
          }}
          aria-disabled={isJoining}
          aria-label={t('inbox.join.aria', { name })}
          look="confirm"
          size="small"
        >
          {t('inbox.join.button')}
        </Button>
      ) : null}
      {kind === 'friend-request' ? (
        <div className="flex shrink-0 items-center gap-[var(--space-1)]">
          <FriendRequestButtons
            platform={platform}
            name={name}
            actions={['accept', 'decline']}
            sending={sending}
            onPress={(answer) => {
              onNotice(null)
              // The row leaves; what became of it is said above the list.
              send(answer, () => {
                onNotice({ text: t(PERSON_ACTION_DONE_KEYS[answer], { name }), failed: false })
                moveFocusOn(rowRef.current)
              })
            }}
          />
        </div>
      ) : null}
      <Button
        data-inbox-stop=""
        onClick={() => {
          if (sending === null) void hide()
        }}
        aria-disabled={sending !== null || undefined}
        aria-label={t(HIDE_ARIA_KEYS[kind], { name })}
        look="plain"
        size="small"
      >
        {t('inbox.hide')}
      </Button>
    </li>
  )
}
