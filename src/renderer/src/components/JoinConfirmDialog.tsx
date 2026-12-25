/**
 * The one dialog that asks before a Join, mounted once in AppShell and opened
 * through `useJoinInstance` by every Join button in the window.
 *
 * A friend is shown as the list has them now. Small changes (the count, the
 * world's name) just update. Once they are somewhere else, Join waits until the
 * user has seen where; once they can't be joined, only Cancel is left.
 *
 * What matters comes first: the kind of instance, the rules that apply there,
 * who is there, how the game starts, then the buttons. "More info" and "Don't
 * ask again" stay quiet. Focus starts on Cancel, the safe answer.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { JoinHandoff, JoinMode, JoinModePreference, Platform } from '@shared/types'
import { isFriendJoinable } from '@shared/joinability'
import { useFriends } from '../queries/friends'
import { useInbox } from '../queries/inbox'
import {
  byName,
  cancelPending,
  friendForPending,
  invalidatePending,
  isWith,
  reviewMove,
  useJoinInstance,
  wireMode,
  type PendingConfirm
} from '../hooks/useJoinInstance'
import { useJoinHandoff } from '../hooks/useJoinHandoff'
import { useScrimDismiss } from '../hooks/useScrimDismiss'
import { keepTabInModal } from '../utils/modalTab'
import { onSessionEnd } from '../utils/onSessionEnd'
import { useSettingsStore } from '../stores/settings'
import { policySpaceFor, type PolicySpace } from '../utils/instancePolicySpace'
import { instancePillFor } from '../utils/instancePill'
import { Avatar } from './Avatar'
import InstancePill from './InstancePill'
import JoinButton from './JoinButton'
import PlatformPill from './PlatformPill'
import PolicySpacePill from './PolicySpacePill'
import SegmentedControl from './SegmentedControl'

/** As on a hot instance's card: a few, then "+N". */
const WHO_THERE_MAX_AVATARS = 4

const MODE_VALUES: readonly JoinMode[] = ['vr', 'desktop']
const MODE_LABEL_KEYS: Record<JoinMode, string> = {
  vr: 'joinConfirm.mode.vr',
  desktop: 'joinConfirm.mode.desktop'
}

/** Platform-specific explanatory copy for the same classification as the pill. */
function moreInfoKey(space: PolicySpace, platform: Platform): string {
  if (space === 'public') return 'policySpace.more.public'
  if (space === 'private') {
    return platform === 'vrchat' ? 'policySpace.more.privateVrc' : 'policySpace.more.privateCvr'
  }
  return 'policySpace.more.unknown'
}

/** The quiet "will launch in …" line for a CVR friend with an EXPLICIT mode
 *  preference (no picker) — the dialog must say what confirming will do.
 *  Quoted-literal map so the i18n parity scan covers the keys. */
const WILL_LAUNCH_KEYS: Record<Exclude<JoinModePreference, 'ask'>, string> = {
  vr: 'joinConfirm.willLaunch.vr',
  desktop: 'joinConfirm.willLaunch.desktop'
}

/** What Join does when the game is already open, per platform. Quoted-literal
 *  map so the i18n parity scan covers the keys. ChilloutVR has one way only. */
const OPEN_GAME_KEYS: Record<Platform, Partial<Record<JoinHandoff, string>>> = {
  vrchat: {
    'in-game': 'joinConfirm.openGame.vrchatInGame',
    invite: 'joinConfirm.openGame.vrchatInvite'
  },
  chilloutvr: { 'in-game': 'joinConfirm.openGame.chilloutvrInGame' }
}

/** The copy for a Join into an already-open game, or null when Join launches
 *  (or main has not answered yet). */
function openGameKey(platform: Platform, handoff: JoinHandoff | 'pending' | null): string | null {
  return handoff === null || handoff === 'pending'
    ? null
    : (OPEN_GAME_KEYS[platform][handoff] ?? null)
}

type Pending<Source extends PendingConfirm['source']> = Extract<PendingConfirm, { source: Source }>

export default function JoinConfirmDialog(): React.JSX.Element | null {
  const { pendingConfirm } = useJoinInstance()

  // A Join and what it said belong to one signed-in account, also with the
  // dialog closed, so this stays mounted.
  useEffect(() => {
    const unsubscribe = onSessionEnd(invalidatePending)
    return () => {
      unsubscribe()
      invalidatePending()
    }
  }, [])

  if (pendingConfirm === null) return null
  // Keyed by opening: another Join starts afresh, while a friend who moves
  // keeps the picked mode and the focus.
  const { requestId } = pendingConfirm
  if (pendingConfirm.source === 'friend')
    return <FriendJoinDialog key={requestId} pending={pendingConfirm} />
  if (pendingConfirm.source === 'explore')
    return <RoomJoinDialog key={requestId} pending={pendingConfirm} />
  return <InviteJoinDialog key={requestId} pending={pendingConfirm} />
}

/**
 * The modal every join confirmation wears: header, launch line, buttons, focus
 * and keys. Mounted for exactly one open. `children` is what the join is for.
 */
function JoinDialogFrame({
  join,
  title,
  pill = null,
  blocked = false,
  onReview,
  children
}: {
  /** What Join sends. */
  join: PendingConfirm
  title: string
  pill?: ReturnType<typeof instancePillFor> | null
  /** The join can't go ahead now; Cancel still can. */
  blocked?: boolean
  /** Set while the friend has moved: replaces the never-ask-again footnote. */
  onReview?: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const { platform, requestId } = join
  const { isJoining, confirmPending } = useJoinInstance()
  const { onPointerDown: onScrimPointerDown, onClick: onScrimClick } = useScrimDismiss(
    !isJoining,
    cancelPending
  )
  const joinMode = useSettingsStore((s) => s.settings.joinMode)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const [mode, setMode] = useState<JoinMode>('desktop')
  const handoff = useJoinHandoff(platform, requestId)
  const panelRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const launchedRef = useRef(false)

  // Focus Cancel on open; on close go back to whatever opened the dialog, or
  // after a launch to the page (or the sheet the opener sits in), not to the
  // control the user already acted on.
  useEffect(() => {
    const opener = document.activeElement
    cancelRef.current?.focus()
    return () => {
      if (launchedRef.current) focusAfterLaunch(opener)
      else focusOpener(opener)
    }
  }, [])

  // The trap stays active during a launch: the modal is inert, but focus must
  // not escape to the background. Escape is ignored then, like Cancel.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        if (!isJoining) cancelPending()
        return
      }
      const panel = panelRef.current
      if (event.key === 'Tab' && panel !== null) keepTabInModal(event, panel, getFocusables(panel))
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isJoining])

  // While a launch is in flight every control is disabled. Keep focus on a
  // valid anchor (the panel itself) so Tab can never walk the background.
  useEffect(() => {
    if (!isJoining) return
    launchedRef.current = true
    const panel = panelRef.current
    if (panel === null) return
    const focusables = getFocusables(panel)
    if (!focusables.some((element) => element === document.activeElement))
      (focusables[0] ?? panel).focus({ preventScroll: true })
  }, [isJoining])

  // A game that is already open ignores VR or desktop, so it gets a note
  // instead. ChilloutVR takes the choice; VRChat has its own setting for it.
  const openGame = openGameKey(platform, handoff)
  const checkingGame = handoff === 'pending'
  const asksMode = platform === 'chilloutvr' && joinMode === 'ask' && openGame === null
  // Join waits for the check rather than guess a mode while the answer is out.
  const awaitingChoice = checkingGame && asksMode
  const launchMode = asksMode ? mode : wireMode(platform, joinMode)

  async function joinAndNeverAskAgain(): Promise<void> {
    // Only after a Join that went through, never after one that was called off.
    if (await confirmPending(join, launchMode))
      updateSettings({ confirmJoin: false, ...(asksMode ? { joinMode: mode } : {}) })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-[var(--space-6)]">
      {/* Soft scrim (owner-ruled, the VRX-225 pattern) — pure depth; a press
          or tap on it closes only this dialog (useScrimDismiss), but not while
          the launch is in flight (the modal is inert then). */}
      <div
        data-testid="join-confirm-scrim"
        aria-hidden="true"
        onPointerDown={onScrimPointerDown}
        onClick={onScrimClick}
        className="absolute inset-0 bg-[var(--scrim-soft)]"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="join-confirm-title"
        tabIndex={-1}
        className="glass glass-frosted-heavy glass-information relative flex w-[400px] max-w-full flex-col gap-[var(--space-3)] overflow-hidden p-[var(--space-6)] focus:outline-none"
      >
        <div className="flex items-start justify-between gap-[var(--space-3)]">
          <h2
            id="join-confirm-title"
            className="min-w-0 text-base font-semibold text-[var(--text)] break-words"
          >
            {title}
          </h2>
          <div className="flex shrink-0 flex-col items-end gap-[var(--space-1)]">
            <PlatformPill platform={platform} />
            {pill !== null && <InstancePill label={t(pill.labelKey)} tier={pill.tier} />}
          </div>
        </div>

        {children}

        {openGame !== null ? (
          <p className="text-xs text-[var(--text-dim)]">{t(openGame)}</p>
        ) : (
          // While VRX checks, the line keeps its place, so the picker never shows
          // up only to turn into the note.
          <div style={{ visibility: checkingGame ? 'hidden' : undefined }}>
            {platform === 'vrchat' ? (
              <p className="text-xs text-[var(--text-dim)]">{t('joinConfirm.vrchatModeNote')}</p>
            ) : joinMode === 'ask' ? (
              <SegmentedControl
                values={MODE_VALUES}
                active={mode}
                labelKeys={MODE_LABEL_KEYS}
                ariaLabel={t('joinConfirm.mode.aria')}
                disabled={isJoining || blocked}
                onChange={setMode}
              />
            ) : (
              // CVR with an explicit preference: no picker, but the dialog
              // still says what confirming will do.
              <p className="text-xs text-[var(--text-dim)]">{t(WILL_LAUNCH_KEYS[joinMode])}</p>
            )}
          </div>
        )}

        <div className="mt-[var(--space-1)] flex items-center justify-end gap-[var(--space-2)]">
          <button
            ref={cancelRef}
            type="button"
            onClick={cancelPending}
            disabled={isJoining}
            className="rounded-control border border-[var(--border)] bg-[var(--control-fill)] px-[var(--space-4)] py-[var(--space-2)] text-sm font-medium text-[var(--text)] hover:bg-[var(--control-fill-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-colors disabled:pointer-events-none disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <JoinButton
            onClick={() => void confirmPending(join, launchMode)}
            disabled={isJoining || blocked || awaitingChoice}
          >
            {isJoining ? t('explore.joinDenied.busy') : t('joinConfirm.confirm')}
          </JoinButton>
        </div>

        {/* The never-show-again FOOTNOTE is deliberately not a peer of the buttons. */}
        <button
          type="button"
          onClick={onReview ?? (() => void joinAndNeverAskAgain())}
          disabled={isJoining || (onReview === undefined && (blocked || awaitingChoice))}
          className="self-center text-[11px] text-[var(--text-dim)] hover:text-[var(--text)] hover:underline underline-offset-2 focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-colors disabled:pointer-events-none disabled:opacity-50"
        >
          {t(onReview ? 'joinConfirm.review' : 'joinConfirm.dontAskAgain')}
        </button>
      </div>
    </div>
  )
}

/** Quiet progressive disclosure — an inline expander, not a modal. */
function MoreInfo({ text }: { text: string }): React.JSX.Element {
  const { t } = useTranslation()
  const { isJoining } = useJoinInstance()
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        disabled={isJoining}
        onClick={() => setOpen((shown) => !shown)}
        className="text-xs text-[var(--text-dim)] underline decoration-dotted underline-offset-2 hover:text-[var(--text)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-colors disabled:pointer-events-none disabled:opacity-50"
      >
        {t('joinConfirm.moreToggle')}
      </button>
      {open && <p className="mt-[var(--space-1)] text-xs text-[var(--text-dim)]">{text}</p>}
    </div>
  )
}

/** Focusable descendants of the panel, excluding disabled, aria-disabled, and
 *  hidden controls so the trap never land on an inert element. */
function getFocusables(panel: HTMLElement): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )
  ).filter(
    (el) =>
      !el.hasAttribute('disabled') &&
      el.getAttribute('aria-disabled') !== 'true' &&
      !el.hasAttribute('hidden') &&
      // The unchosen option of a picker is reached with the arrow keys, not Tab.
      el.getAttribute('tabindex') !== '-1'
  )
}

/**
 * Where focus goes after a launch. The control that opened the dialog may be
 * busy or gone, so focus normally returns to the page. When that control sits
 * in a sheet that is still open (a world sheet's or a drawer's Join), focus
 * stays in that sheet instead, next to any failure message, and not on the
 * page behind it.
 */
function focusAfterLaunch(opener: Element | null): void {
  const sheet =
    opener instanceof HTMLElement && opener.isConnected
      ? opener.closest<HTMLElement>('[role="dialog"]')
      : null
  if (sheet !== null && sheet.closest('[inert]') === null) {
    const usable = !(opener instanceof HTMLButtonElement && opener.disabled)
    const target = usable && opener instanceof HTMLElement ? opener : getFocusables(sheet)[0]
    if (target !== undefined) {
      target.focus({ preventScroll: true })
      return
    }
  }
  focusMain()
}

/** Back to the control that opened the dialog, unless it is gone or disabled. */
function focusOpener(opener: Element | null): void {
  if (
    opener instanceof HTMLElement &&
    opener.isConnected &&
    !(opener instanceof HTMLButtonElement && opener.disabled)
  ) {
    opener.focus({ preventScroll: true })
  } else {
    focusMain()
  }
}

/** The main landmark (tabIndex -1 in AppShell makes it focusable). */
function focusMain(): void {
  document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true })
}

/** A public room of an Explore world. */
function RoomJoinDialog({ pending }: { pending: Pending<'explore'> }): React.JSX.Element {
  const { t } = useTranslation()
  const labelScheme = useSettingsStore((s) => s.settings.labelScheme)
  const { world, room } = pending
  const words = [room.instanceCategory, ...room.instanceVibes].filter((word) => word !== null)
  return (
    <JoinDialogFrame
      join={pending}
      title={world.name}
      pill={instancePillFor({ type: room.access, opennessUnknown: false }, labelScheme)}
    >
      <div>
        <PolicySpacePill space="public" />
      </div>
      <p className="text-sm text-[var(--text-dim)]">
        {room.occupancy.state === 'complete'
          ? t('joinConfirm.peopleCount', { count: room.occupancy.value })
          : t('explore.countUnknown')}
      </p>
      {words.length > 0 && <p className="text-xs text-[var(--text-dim)]">{words.join(' · ')}</p>}
      <MoreInfo text={t('policySpace.more.public')} />
    </JoinDialogFrame>
  )
}

/** An invite row: who sent it and the world it named. Nothing more is known here. */
function InviteJoinDialog({ pending }: { pending: Pending<'invite'> }): React.JSX.Element {
  const { t } = useTranslation()
  const { platform, id, senderName, worldName } = pending
  // The row can leave while its dialog is open (hidden elsewhere, or a newer
  // invite took its place). Main would refuse it; say so before a press.
  const rows = useInbox().data?.items
  const gone =
    rows !== undefined &&
    !rows.some((row) => row.platform === platform && row.id === id && row.canJoin === true)
  return (
    <JoinDialogFrame
      join={pending}
      title={worldName ?? t('inbox.join.titleNoWorld', { name: senderName })}
      blocked={gone}
    >
      <p className="text-sm text-[var(--text-dim)] break-words">
        {t('inbox.join.context', { name: senderName })}
      </p>
      <Notice text={gone ? t('inbox.join.gone') : null} />
    </JoinDialogFrame>
  )
}

function FriendJoinDialog({ pending }: { pending: Pending<'friend'> }): React.JSX.Element {
  const { t } = useTranslation()
  const labelScheme = useSettingsStore((s) => s.settings.labelScheme)
  const { platform } = pending
  const friends = useFriends(platform)
  const live = friendForPending(friends.data, pending)
  // Where someone is who can't be joined (Ask Me, Do Not Disturb) is theirs to
  // keep: nothing below may show it.
  const shown = live !== undefined && isFriendJoinable(live) ? live : null
  const instance = shown?.instance ?? null
  const gone = friends.isError || shown === null
  const moved = shown !== null && !isWith(shown, pending.friend)
  const { displayName } = live ?? pending.friend

  const pill = instance && instancePillFor(instance, labelScheme)
  const policySpace = instance ? policySpaceFor(platform, instance) : 'unknown'
  // The same faces, in the same order, as on the hot instance's card.
  const present = shown
    ? (friends.data ?? []).filter((friend) => isWith(friend, shown)).sort(byName)
    : []
  const faces = present.slice(0, WHO_THERE_MAX_AVATARS)
  const overflow = present.length - faces.length

  return (
    <JoinDialogFrame
      join={shown ? { ...pending, friend: shown } : pending}
      // A kind of instance VRX could not read is not named as a fact.
      title={
        pill && instance?.opennessUnknown !== true
          ? t('joinConfirm.title', { type: t(pill.labelKey) })
          : t('joinConfirm.titleUnknown')
      }
      pill={pill}
      blocked={pending.waiting || gone || moved}
      onReview={!pending.waiting && !gone && moved && shown ? () => reviewMove(shown) : undefined}
    >
      <p className="text-sm text-[var(--text-dim)] break-words">
        {t('joinConfirm.context', {
          name: displayName,
          world: instance?.worldName ?? t('friends.instance.unknownWorld')
        })}
      </p>
      {instance && (
        <div>
          <PolicySpacePill space={policySpace} />
        </div>
      )}
      <Notice
        text={
          pending.waiting
            ? t('joinConfirm.waiting')
            : gone
              ? t('joinConfirm.unavailable', { name: pending.friend.displayName })
              : moved
                ? t('joinConfirm.driftNotice', { name: displayName })
                : null
        }
      />
      <MoreInfo text={t(moreInfoKey(policySpace, platform))} />
      {present.length > 0 && (
        <div
          role="list"
          aria-label={t('dashboard.friendsHereAria', {
            count: present.length,
            names: present.map((friend) => friend.displayName).join(t('listSeparator'))
          })}
          className="flex items-center gap-[var(--space-2)]"
        >
          {faces.map((friend) => (
            <span role="listitem" key={friend.platformUserId} title={friend.displayName}>
              <Avatar friend={friend} ariaLabel={friend.displayName} />
            </span>
          ))}
          {overflow > 0 && (
            <span className="shrink-0 text-[13.5px] font-bold text-[var(--text)]">
              {t('dashboard.friendsOverflow', { count: overflow })}
            </span>
          )}
        </div>
      )}
    </JoinDialogFrame>
  )
}

/** Stays mounted, so a line that appears while the dialog is open is announced. */
function Notice({ text }: { text: string | null }): React.JSX.Element {
  return (
    <div role="status" className="contents">
      {text !== null && <p className="text-sm text-[var(--text-dim)]">{text}</p>}
    </div>
  )
}
