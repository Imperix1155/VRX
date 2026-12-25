import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isFriendJoinable } from '@shared/joinability'
import { PLATFORM_NAMES, PLATFORM_SHORT_NAMES } from '@shared/types'
import { JOIN_TEXT, useJoinInstance } from '../hooks/useJoinInstance'
import { useLastShown } from '../hooks/useLastShown'
import { useOverlay } from '../hooks/useOverlay'
import { platformBadgeStyle } from '../utils/platformBadge'
import { inPlatformOrder } from '../utils/platformOrder'
import type { ProfileTarget, ResolvedProfile } from '../utils/projectLinkedFriends'
import { ringFor } from '../utils/statusRing'
import { TRUST_RANK_KEY } from '../utils/trustRank'
import { Avatar } from './Avatar'
import CloseButton from './CloseButton'
import DrawerFullProfile from './DrawerFullProfile'
import FriendAlertBell from './FriendAlertBell'
import FriendFavoriteStar from './FriendFavoriteStar'
import FriendHistoryDialog from './FriendHistoryDialog'
import { FriendNote, PersonNote } from './FriendNotes'
import IdentitiesDialog from './IdentitiesDialog'
import JoinButton from './JoinButton'
import LinkedDestinationChooser from './LinkedDestinationChooser'
import LinkedWorlds from './LinkedWorlds'

/** What a status means, beside its word. Active on the website has none.
 *  Quoted literals keep the locale parity scan aware of these keys. */
const STATUS_DESCRIPTOR_KEY: Record<string, string> = {
  'friends.status.joinMe': 'drawer.statusDesc.joinMe',
  'friends.status.online': 'drawer.statusDesc.online',
  'friends.status.askMe': 'drawer.statusDesc.askMe',
  'friends.status.dnd': 'drawer.statusDesc.dnd',
  'friends.presence.offline': 'drawer.statusDesc.offline'
}

/**
 * Friend details (DESIGN.md §9.2): a glass card that slides in at the right,
 * for one account or for a linked person. The list beside it stays usable, so
 * it is a dialog that is not modal: `useOverlay` says how it closes. A press
 * on another friend (`data-drawer-opener`) shows that friend in it.
 */
export default function FriendDrawer({
  selection,
  ...drawer
}: {
  /** Whose details it shows; null slides it out. */
  selection: ResolvedProfile | null
  onNavigate: (target: ProfileTarget) => void
  onClose: () => void
}): React.JSX.Element | null {
  const { item, open, opening } = useLastShown(selection)
  return item === null ? null : <Drawer key={opening} {...drawer} selection={item} open={open} />
}

function Drawer({
  selection,
  open,
  onNavigate,
  onClose
}: {
  selection: ResolvedProfile
  open: boolean
  onNavigate: (target: ProfileTarget) => void
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { target } = selection
  const owner =
    target.kind === 'person'
      ? `person:${target.personId}`
      : `${target.account.platform}:${target.account.friendId}`
  const panel = useRef<HTMLDivElement>(null)
  useOverlay({ open, panel, onClose, item: owner, switches: '[data-drawer-opener]' })

  // The button that goes from a linked person to one account, or back, leaves
  // with its view. The one that undoes it has focus next.
  const undo = useRef<string>(undefined)
  useLayoutEffect(() => {
    if (undo.current) panel.current?.querySelector<HTMLElement>(undo.current)?.focus()
    undo.current = undefined
  }, [owner])

  return (
    <div inert={!open} aria-hidden={!open}>
      {/* Only depth: the list under it takes every press. */}
      <div
        data-testid="friend-drawer-scrim"
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-40 bg-[var(--scrim-soft)] motion-safe:transition-opacity motion-safe:duration-[260ms] ${
          open ? 'opacity-100 starting:opacity-0' : 'opacity-0'
        }`}
      />
      <div
        ref={panel}
        role="dialog"
        aria-label={selection.name || t('linking.unknownName')}
        className={`glass glass-sheet fixed top-[14px] right-[14px] bottom-[14px] z-50 flex w-[372px] flex-col motion-safe:transition-transform motion-safe:duration-[260ms] motion-safe:ease-[cubic-bezier(0.32,0.72,0.29,1)] ${
          open
            ? 'translate-x-0 starting:translate-x-[calc(100%+14px)]'
            : 'translate-x-[calc(100%+14px)]'
        }`}
      >
        <CloseButton
          onClose={onClose}
          className="absolute top-[var(--space-3)] right-[var(--space-3)] z-10"
        />
        {/* Someone else's start at the top, with nothing left open. */}
        <Details
          key={owner}
          selection={selection}
          open={open}
          onNavigate={(next, undoneBy) => {
            undo.current = undoneBy
            onNavigate(next)
          }}
        />
      </div>
    </div>
  )
}

function Details({
  selection,
  open,
  onNavigate
}: {
  selection: ResolvedProfile
  open: boolean
  /** `undoneBy` selects the button there that leads back here. */
  onNavigate: (target: ProfileTarget, undoneBy?: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { target, profile, accounts, header } = selection
  const name = selection.name || t('linking.unknownName')
  /** The linked person whose details these are, or null for one account's. */
  const person = target.kind === 'person' ? profile : null
  const [dialog, setDialog] = useState<'join' | 'history' | 'identities' | null>(null)
  const closeDialog = (): void => setDialog(null)
  const { isJoining, joinFailureFor, join } = useJoinInstance()
  const joinFailure = joinFailureFor(...accounts)
  const joinable = accounts.some(isFriendJoinable)

  const { colorVar, labelKey } = ringFor(header)
  const descriptorKey = STATUS_DESCRIPTOR_KEY[labelKey]
  // VRChat keeps an offline friend's last custom status; it is old news.
  const customStatus =
    header.platform === 'vrchat' && header.presence.state !== 'offline'
      ? header.statusDescription
      : null
  const trustRank = accounts.find(({ platform }) => platform === 'vrchat')?.trustRank

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-[var(--space-4)] overflow-y-auto p-[var(--space-4)]">
        {target.kind === 'account' && profile !== null && (
          <button
            type="button"
            data-drawer-back=""
            className="self-start text-[12px] text-[var(--text-dim)] hover:text-[var(--text)]"
            onClick={() =>
              onNavigate(
                { kind: 'person', personId: profile.id, anchor: target.account },
                `[data-drawer-account="${target.account.platform}"]`
              )
            }
          >
            {t('linking.back')}
          </button>
        )}
        <div className="flex items-center gap-[var(--space-3)] pr-[var(--space-8)]">
          <Avatar
            friend={header}
            variant="drawer"
            mergedWith={
              person?.pictureMode === 'merged'
                ? accounts.find(({ platform }) => platform !== header.platform)
                : undefined
            }
          />
          <div className="min-w-0">
            {/* Two lines, then clamped: a long name stays readable, and the
                title shows it in full. The status under it, too. */}
            <h2
              className="line-clamp-2 break-words text-[18px] leading-tight font-bold text-[var(--text)]"
              title={selection.name || undefined}
            >
              {name}
            </h2>
            {customStatus && (
              <p
                className="line-clamp-2 break-words text-[12.5px] text-[var(--text-dim)]"
                title={customStatus}
              >
                {customStatus}
              </p>
            )}
            {person ? (
              <div className="mt-[var(--space-1)] flex gap-[var(--space-2)]">
                {inPlatformOrder(person.members).map(({ platform, friendId }) => {
                  const isListed = accounts.some((account) => account.platform === platform)
                  // It looks like the platform badge, so its name says where it goes.
                  const view = t('linking.manage.view', { platform: PLATFORM_NAMES[platform] })
                  return (
                    <button
                      key={platform}
                      type="button"
                      data-drawer-account={platform}
                      disabled={!isListed}
                      aria-label={view}
                      title={isListed ? view : t('linking.unavailable')}
                      className="rounded-pill border px-[var(--space-2)] text-[11px] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] disabled:opacity-50"
                      style={platformBadgeStyle(platform)}
                      onClick={() =>
                        onNavigate(
                          { kind: 'account', personId: person.id, account: { platform, friendId } },
                          '[data-drawer-back]'
                        )
                      }
                    >
                      {PLATFORM_NAMES[platform]}
                    </button>
                  )
                })}
              </div>
            ) : (
              <span
                className="glass-chip mt-[var(--space-1)] inline-flex h-[24px] items-center rounded-[9px] border px-[var(--space-2-5)] text-[11px] font-semibold"
                style={platformBadgeStyle(header.platform)}
              >
                {PLATFORM_NAMES[header.platform]}
              </span>
            )}
          </div>
        </div>

        {/* The status in words: the ring around the picture is never the only sign. */}
        <div
          className="glass-chip flex items-center gap-[var(--space-2)] rounded-[10px] border px-[var(--space-3)] py-[var(--space-2)]"
          style={{
            borderColor: `color-mix(in srgb, var(${colorVar}) 30%, transparent)`,
            background: `color-mix(in srgb, var(${colorVar}) 10%, transparent)`
          }}
        >
          <span
            aria-hidden="true"
            className="h-[10px] w-[10px] shrink-0 rounded-full"
            style={{ background: `var(${colorVar})` }}
          />
          {/* The `-text` companion reads on the band in both themes. */}
          <span className="text-[14px] font-bold" style={{ color: `var(${colorVar}-text)` }}>
            {t(labelKey)}
          </span>
          {person && (
            <span className="text-[11px] text-[var(--text-dim)]">
              {PLATFORM_SHORT_NAMES[header.platform]}
            </span>
          )}
          {descriptorKey && (
            <span className="ml-auto text-right text-[12px] text-[var(--text-dim)]">
              {t(descriptorKey)}
            </span>
          )}
        </div>

        {accounts.some(({ presence }) => presence.state === 'in-game') && (
          <div className="flex flex-col gap-[var(--space-2)]">
            <h3 className="text-[10.5px] font-semibold tracking-widest text-[var(--text-dim)] uppercase">
              {t('drawer.where')}
            </h3>
            <LinkedWorlds accounts={accounts} variant="drawer" />
          </div>
        )}

        {(joinable || joinFailure) && (
          <div className="flex flex-col gap-[var(--space-1)]">
            {joinable && (
              <JoinButton
                onClick={() => {
                  if (isJoining) return
                  if (person) setDialog('join')
                  else if (isFriendJoinable(header)) void join(header)
                }}
                aria-disabled={isJoining}
                className="w-full"
              >
                {t('drawer.join')}
              </JoinButton>
            )}
            <span
              role="status"
              className="block min-h-[16px] text-center text-[12px] text-[var(--text-dim)]"
            >
              {joinFailure ? t(JOIN_TEXT[joinFailure]) : ''}
            </span>
          </div>
        )}

        {person ? (
          <PersonNote personId={person.id} open={open} />
        ) : (
          <FriendNote friend={header} open={open} />
        )}
        {trustRank && (
          <p className="text-[12px] text-[var(--text-dim)]">
            {t('drawer.trust', { rank: t(TRUST_RANK_KEY[trustRank]) })}
          </p>
        )}
        <DrawerFullProfile accounts={accounts} />
      </div>

      {/* Pinned below what scrolls. */}
      <div className="flex shrink-0 items-center gap-[var(--space-2)] px-[var(--space-4)] pt-[var(--space-2)] pb-[var(--space-4)]">
        <button
          type="button"
          className="linked-identities rounded-control border border-transparent px-[var(--space-3)] py-[var(--space-2)] text-[12px] font-semibold"
          onClick={() => setDialog('identities')}
        >
          <span
            style={{
              background:
                'linear-gradient(90deg, var(--plat-vrc-ghost-text), var(--plat-cvr-ghost-text))',
              backgroundClip: 'text',
              color: 'transparent'
            }}
          >
            {t('linking.identities')}
          </span>
        </button>
        <button
          type="button"
          data-drawer-history=""
          className="rounded-control px-[var(--space-3)] py-[var(--space-2)] text-[12px] font-semibold text-[var(--text-dim)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-dim)] motion-safe:transition-colors"
          onClick={() => setDialog('history')}
        >
          {t('history.button')}
        </button>
        <div className="ml-auto flex items-center gap-[var(--space-2)]">
          <FriendFavoriteStar accounts={accounts} name={name} />
          <FriendAlertBell accounts={accounts} name={name} />
        </div>
      </div>

      {dialog === 'join' && <LinkedDestinationChooser accounts={accounts} onClose={closeDialog} />}
      {dialog === 'history' && (
        <FriendHistoryDialog accounts={accounts} name={name} onClose={closeDialog} />
      )}
      {dialog === 'identities' && (
        <IdentitiesDialog selection={selection} onNavigate={onNavigate} onClose={closeDialog} />
      )}
    </>
  )
}
