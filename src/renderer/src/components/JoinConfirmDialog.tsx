/**
 * JoinConfirmDialog (VRX-210 + VRX-239/241) — the ONE join confirmation control
 * surface. Mounted once in AppShell; fed by the shared useJoinInstance store, so
 * every join path (row pill, drawer Join, hot-instance card) funnels here when
 * `settings.confirmJoin` is on.
 *
 * A TRUE modal (aria-modal). Per the owner's ruling it wears the VRX-225
 * drawer's SOFT scrim, not the heavier `--scrim` DESIGN.md names for modals,
 * and a press or tap on it closes the dialog (useScrimDismiss).
 *
 * Visual-weight order (owner-ruled): type-named headline → policy space (the
 * moderation context) → who's-there → mode → actions. The "More info" expander
 * and the never-show-again control stay quiet footnotes, never peers of the
 * Confirm/Cancel buttons. Focus lands on Cancel (the safe default); Confirm
 * is visually primary but never auto-focused.
 *
 * VRX-239/241 liveness: the dialog renders from the LIVE friend in the TanStack
 * cache, keyed by platform+platformUserId. Cosmetic updates (userCount,
 * worldName, status) update quietly. If the live friend moves to a different
 * instance, the dialog enters DRIFT state: a notice, Confirm disabled, and a
 * Review action that accepts the new target. If the live friend disappears or
 * becomes non-joinable, the dialog enters UNAVAILABLE state (Cancel only). The
 * modal is inert while a launch IPC is in flight.
 *
 * CVR privacy values that defensive parsing cannot recognize keep their safe
 * invite-shaped degradation but carry `opennessUnknown`; this dialog treats
 * that flag like missing instance data and makes no false privacy claim.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExploreRoom } from '@shared/explore'
import type { Friend, JoinHandoff, JoinMode, JoinModePreference, Platform } from '@shared/types'
import { isFriendJoinable } from '@shared/joinability'
import { hotInstanceKey } from '@shared/hotInstanceKey'
import { useFriends } from '../queries/friends'
import { useInbox } from '../queries/inbox'
import {
  friendForPending,
  resolveWireMode,
  useJoinInstance,
  type ExplorePendingConfirm,
  type FriendPendingConfirm,
  type InvitePendingConfirm
} from '../hooks/useJoinInstance'
import { useJoinHandoff } from '../hooks/useJoinHandoff'
import { useScrimDismiss } from '../hooks/useScrimDismiss'
import { keepTabInModal } from '../utils/modalTab'
import { useSettingsStore } from '../stores/settings'
import { LABEL_KEYS_BY_SCHEME } from '../utils/instanceTypeLabels'
import { policySpaceFor, type PolicySpace } from '../utils/instancePolicySpace'
import { instancePillFor } from '../utils/instancePill'
import { Avatar } from './Avatar'
import InstancePill from './InstancePill'
import PlatformPill from './PlatformPill'
import PolicySpacePill from './PolicySpacePill'
import SegmentedControl from './SegmentedControl'

/** Same ≤4-then-overflow discipline as the hot-instance card's who's-here. */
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

/**
 * The launch line (mode picker or launch note) while main checks whether the
 * game is already open: it keeps its place but stays hidden and inert, so the
 * dialog never shows a picker that then turns into the open-game note.
 */
function LaunchLine({
  checking,
  children
}: {
  checking: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={checking ? 'invisible' : undefined}
      inert={checking}
      aria-hidden={checking || undefined}
    >
      {children}
    </div>
  )
}

export default function JoinConfirmDialog(): React.JSX.Element | null {
  const { pendingConfirm, invalidatePending } = useJoinInstance()

  // Scope all join state to its live platform session. Direct joins and failure
  // lines need the same cleanup as an open dialog, so this never unmounts. The
  // shared store ignores a platform nothing is pending, running or failed on.
  useEffect(() => {
    const unsubscribeIdentity = window.vrx?.onIdentityBoundary?.(({ platform }) =>
      invalidatePending(platform)
    )
    const unsubscribeFriend = window.vrx?.onFriendEvent?.((event) => {
      if (event.type === 'auth-invalidated') invalidatePending(event.platform)
    })
    return () => {
      unsubscribeIdentity?.()
      unsubscribeFriend?.()
      // Not cancelPending: a launch may still be settling, and that would leave
      // the latch alive.
      invalidatePending()
    }
  }, [invalidatePending])

  // Keyed by open, never by friend: a new dialog starts fresh, while a move
  // (same open) keeps the picked mode and the focus.
  if (pendingConfirm === null) return null
  return pendingConfirm.source === 'friend' ? (
    <FriendJoinDialog key={pendingConfirm.requestId} pending={pendingConfirm} />
  ) : (
    <DirectJoinDialog key={pendingConfirm.requestId} pending={pendingConfirm} />
  )
}

/**
 * The modal every join confirmation wears: header, launch line, buttons, focus
 * and keys. Mounted for exactly one open. `children` is what the join is for.
 */
function JoinDialogFrame({
  platform,
  requestId,
  title,
  pill,
  blocked,
  onReview,
  children
}: {
  platform: Platform
  requestId: number
  title: string
  pill: ReturnType<typeof instancePillFor> | null
  /** The join can't go ahead now; Cancel still can. */
  blocked: boolean
  /** Set while the friend has moved: replaces the never-ask-again footnote. */
  onReview?: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const { isJoining, confirmPending, cancelPending } = useJoinInstance()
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
  }, [isJoining, cancelPending])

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

  // Mode: the CVR picker only appears for joinMode 'ask' (research-settled —
  // CVR's deep link genuinely honors startInVR). VRChat can never select a
  // mode over its launch URI, so it gets the honest one-line note instead of
  // a fake control.
  // A game that is already open ignores VR/desktop, so it gets a note instead.
  // While VRX checks, the launch line keeps its place hidden (LaunchLine), and
  // that hidden picker offers no choice yet.
  const openGame = openGameKey(platform, handoff)
  const checkingGame = handoff === 'pending'
  const asksMode = platform === 'chilloutvr' && joinMode === 'ask'
  const showModePicker = openGame === null && !checkingGame && asksMode
  // Join waits for the check rather than guess a mode while the answer is out.
  const awaitingChoice = checkingGame && asksMode
  const resolvedMode = showModePicker ? mode : resolveWireMode({ platform }, joinMode)

  async function joinAndNeverAskAgain(): Promise<void> {
    // Persist the setting ONLY after a successful join — an aborted or
    // drifted confirm must not alter user preferences (VRX-239/241).
    const result = await confirmPending(resolvedMode)
    if (result === 'joined') {
      updateSettings({
        confirmJoin: false,
        ...(showModePicker ? { joinMode: mode } : {})
      })
    }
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
          <LaunchLine checking={checkingGame}>
            {platform === 'vrchat' ? (
              <p className="text-xs text-[var(--text-dim)]">{t('joinConfirm.vrchatModeNote')}</p>
            ) : joinMode === 'ask' ? (
              <SegmentedControl
                values={MODE_VALUES}
                active={mode}
                labelKeys={MODE_LABEL_KEYS}
                ariaLabel={t('joinConfirm.mode.aria')}
                disabled={isJoining || blocked || checkingGame}
                onChange={setMode}
              />
            ) : (
              // CVR with an explicit preference: no picker, but the dialog
              // still says what confirming will do.
              <p className="text-xs text-[var(--text-dim)]">{t(WILL_LAUNCH_KEYS[joinMode])}</p>
            )}
          </LaunchLine>
        )}

        <div className="mt-[var(--space-1)] flex items-center justify-end gap-[var(--space-2)]">
          <button
            ref={cancelRef}
            type="button"
            onClick={cancelPending}
            disabled={isJoining}
            className="rounded-control border border-[var(--border)] bg-[var(--control-fill)] px-[var(--space-4)] py-[var(--space-2)] text-sm font-medium text-[var(--text)] hover:bg-[var(--control-fill-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-colors disabled:pointer-events-none disabled:opacity-50"
          >
            {t('joinConfirm.cancel')}
          </button>
          {/* Visually primary (the drawer Join recipe) but never auto-focused. */}
          <button
            type="button"
            onClick={() => void confirmPending(resolvedMode)}
            disabled={isJoining || blocked || awaitingChoice}
            className="rounded-control border px-[var(--space-4)] py-[var(--space-2)] text-sm font-semibold hover:brightness-110 active:brightness-95 focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-[filter] disabled:pointer-events-none disabled:opacity-50"
            style={{
              borderColor:
                'color-mix(in srgb, var(--op-public) var(--pill-edge-strong), transparent)',
              background:
                'color-mix(in srgb, var(--op-public) var(--pill-tint-strong), transparent)',
              color: 'var(--op-public-text)'
            }}
          >
            {isJoining ? t('explore.joinDenied.busy') : t('joinConfirm.confirm')}
          </button>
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

/**
 * A Join that is not through a friend: an Explore room, or an invite row. Each
 * is a distinct, typed source; neither is ever dressed up as a Friend. An
 * invite shows who sent it and the world it named: its access and who is there
 * are not known, so no pill or count stands in.
 */
function DirectJoinDialog({
  pending
}: {
  pending: ExplorePendingConfirm | InvitePendingConfirm
}): React.JSX.Element {
  const { t } = useTranslation()
  const labelScheme = useSettingsStore((s) => s.settings.labelScheme)
  // An invite row can leave while its dialog is open (hidden elsewhere, or a
  // newer invite took its place). Main would refuse it; say so before a press.
  const inbox = useInbox()
  if (pending.source === 'explore') {
    const { world, room } = pending
    return (
      <JoinDialogFrame
        platform={pending.platform}
        requestId={pending.requestId}
        title={world.name}
        // The same access pill as the friend dialog and the world sheet.
        pill={instancePillFor({ type: room.access, opennessUnknown: false }, labelScheme)}
        blocked={room.action.state !== 'available'}
      >
        <div>
          <PolicySpacePill space="public" />
        </div>
        <p className="text-sm text-[var(--text-dim)]">
          {room.occupancy.state === 'complete'
            ? t('joinConfirm.peopleCount', { count: room.occupancy.value })
            : t('explore.countUnknown')}
        </p>
        <InstanceWords room={room} />
        <MoreInfo text={t('policySpace.more.public')} />
      </JoinDialogFrame>
    )
  }
  const { item, senderName, worldName } = pending
  const gone =
    inbox.data !== undefined &&
    !inbox.data.items.some(
      (row) => row.platform === item.platform && row.id === item.id && row.canJoin === true
    )
  return (
    <JoinDialogFrame
      platform={pending.platform}
      requestId={pending.requestId}
      title={worldName ?? t('inbox.join.titleNoWorld', { name: senderName })}
      pill={null}
      blocked={gone}
    >
      <p className="text-sm text-[var(--text-dim)] break-words">
        {t('inbox.join.context', { name: senderName })}
      </p>
      {/* Stays mounted so a row leaving while the dialog is open is announced. */}
      <div role="status" className="contents">
        {gone && <p className="text-sm text-[var(--text-dim)]">{t('inbox.join.gone')}</p>}
      </div>
    </JoinDialogFrame>
  )
}

/** Category and vibe words for a VRChat room. Absent when the room has neither. */
function InstanceWords({ room }: { room: ExploreRoom }): React.JSX.Element | null {
  const words = [room.instanceCategory, ...room.instanceVibes].filter(
    (part): part is string => part !== null
  )
  if (words.length === 0) return null
  return <p className="text-xs text-[var(--text-dim)]">{words.join(' · ')}</p>
}

function FriendJoinDialog({ pending }: { pending: FriendPendingConfirm }): React.JSX.Element {
  const { t } = useTranslation()
  const { acknowledgePendingTarget } = useJoinInstance()
  const labelScheme = useSettingsStore((s) => s.settings.labelScheme)
  const { platform } = pending

  // The dialog renders from the LIVE friend in the TanStack cache. The waiting
  // guard intentionally reads result.dataUpdatedAt (a render-subscribed field)
  // rather than getQueryState().dataUpdateCount, so an identical-data refetch
  // still re-renders the dialog and lifts the guard.
  const liveQuery = useFriends(platform)

  // The same pick as Confirm: for a Join from a hot instance, a friend still
  // in it stands in once the one Join went through has left.
  const liveFriend = friendForPending(liveQuery.data, pending)
  const liveInstance = liveFriend?.instance ?? null
  const liveKey =
    liveInstance !== null
      ? hotInstanceKey(platform, liveInstance.instanceId, liveInstance.worldId)
      : null
  const isWaiting =
    pending.awaitingCacheAfter !== null &&
    (liveQuery.dataUpdatedAt ?? 0) <= pending.awaitingCacheAfter
  const isJoinableLive = liveFriend ? isFriendJoinable(liveFriend) : false
  const isDrift =
    !isWaiting &&
    !liveQuery.isError &&
    isJoinableLive &&
    liveKey !== null &&
    liveKey !== pending.reviewedTarget.key
  const isUnavailable = !isWaiting && (liveQuery.isError || !isJoinableLive)

  // Fallback to the reviewed identity's display name when the live friend is gone.
  const { displayName } = liveFriend ?? pending
  // R6: once the live friend is no longer joinable (Ask Me/DND, active, offline),
  // their current instance is hidden information and must not reach the copy.
  const instance = isJoinableLive ? liveInstance : null

  const typeLabel =
    instance !== null
      ? t(LABEL_KEYS_BY_SCHEME[labelScheme][instance.type] ?? 'friends.instance.unknownWorld')
      : null
  const policySpace = instance !== null ? policySpaceFor(platform, instance) : 'unknown'
  // The pill is resolved independently of the headline (VRX-244): an unknown-
  // openness instance still gets an honest "Unknown" pill rather than being
  // hidden — hiding it would be the same "quietly withhold the truth" failure
  // the truthful-signals law exists to prevent. `instance === null`
  // (no live instance data at all) has nothing to resolve, so no pill.
  const pill = instance !== null ? instancePillFor(instance, labelScheme) : null
  // A degraded CVR privacy flag or missing instance data must not headline a
  // guessed type. Policy Unknown can also mean an impossible platform/type
  // pairing, so policy space does not drive the access-type title.
  const title =
    typeLabel !== null && instance?.opennessUnknown !== true
      ? t('joinConfirm.title', { type: typeLabel })
      : t('joinConfirm.titleUnknown')

  // Who's-there: the SHARED hot-instance derivation (VRX-237) — same platform
  // AND same hotInstanceKey (platform-aware), joinable members only
  // (isFriendJoinable — the owner privacy law hides Ask Me/DND). One
  // derivation with the hot card: the dialog never contradicts the card.
  const present = (liveQuery.data ?? []).filter(
    (f): f is Friend =>
      instance !== null &&
      liveKey !== null &&
      f.platform === platform &&
      isFriendJoinable(f) &&
      hotInstanceKey(f.platform, f.instance?.instanceId ?? null, f.instance?.worldId ?? null) ===
        liveKey
  )
  // Alphabetical, like the hot card and sheet, so the faces come in the same
  // order everywhere this instance shows them.
  present.sort((a, b) => a.displayName.localeCompare(b.displayName))
  const shown = present.slice(0, WHO_THERE_MAX_AVATARS)
  const overflow = present.length - shown.length

  return (
    <JoinDialogFrame
      platform={platform}
      requestId={pending.requestId}
      title={title}
      pill={pill}
      blocked={isWaiting || isDrift || isUnavailable}
      onReview={isDrift ? () => acknowledgePendingTarget(liveKey) : undefined}
    >
      {/* World/friend context followed by the independent moderation context. */}
      <p className="text-sm text-[var(--text-dim)] break-words">
        {t('joinConfirm.context', {
          name: displayName,
          world: instance?.worldName ?? t('friends.instance.unknownWorld')
        })}
      </p>
      {instance !== null && (
        <div>
          <PolicySpacePill space={policySpace} />
        </div>
      )}

      {/* Drift / unavailable / waiting notices — quiet-styled per VRX-245.
          One status region that stays mounted, so a notice appearing while
          the dialog is open is announced. `contents` keeps the column gap. */}
      <div role="status" className="contents">
        {isDrift && (
          <p className="text-sm text-[var(--text-dim)]">
            {t('joinConfirm.driftNotice', { name: displayName })}
          </p>
        )}
        {isWaiting && <p className="text-sm text-[var(--text-dim)]">{t('joinConfirm.waiting')}</p>}
        {isUnavailable && (
          <p className="text-sm text-[var(--text-dim)]">
            {t('joinConfirm.unavailable', { name: pending.displayName })}
          </p>
        )}
      </div>

      <MoreInfo text={t(moreInfoKey(policySpace, platform))} />

      {/* Who's-there — the substance. A real LIST: the group aria-label
          carries the full names while each avatar's accessible name is the
          friend's display name (never a bare repeated status). ≤4 avatars +
          "+N" (hot-card pattern). */}
      {present.length > 0 && (
        <div
          role="list"
          aria-label={t('dashboard.friendsHereAria', {
            count: present.length,
            names: present.map((f) => f.displayName).join(t('listSeparator'))
          })}
          className="flex items-center gap-[var(--space-2)]"
        >
          {shown.map((f) => (
            <span role="listitem" key={`${f.platform}:${f.platformUserId}`} title={f.displayName}>
              <Avatar friend={f} ariaLabel={f.displayName} />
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
