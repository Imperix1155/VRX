import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  ExploreCount,
  ExploreJoinDenial,
  ExploreRoom,
  ExploreWorldSnapshot
} from '@shared/explore'
import { languageTagLabel } from '@shared/languageTag'
import { shareLink } from '@shared/shareLinks'
import { PLATFORM_NAMES } from '@shared/types'
import { ROOM_JOIN_TEXT, type JoinFeedback } from '../hooks/useJoinInstance'
import { useSettingsStore } from '../stores/settings'
import { formatCount, regionLabelKey } from '../utils/exploreFormat'
import { instancePillFor, JOIN_STYLE } from '../utils/instancePill'
import { reveal } from '../utils/reveal'
import BottomSheet from './BottomSheet'
import HomeWorldControl from './HomeWorldControl'
import InstancePill from './InstancePill'
import PlatformPill from './PlatformPill'
import { SheetFacts, type SheetFact } from './SheetFacts'
import WorldFavoriteStar from './WorldFavoriteStar'
import WorldRatingControl from './WorldRatingControl'

/** Explore's own rooms of a world count as fresh this long. */
const FRESH_MS = 60_000

const denialKey: Readonly<Record<ExploreJoinDenial, string>> = {
  full: 'explore.joinDenied.full',
  restricted: 'explore.joinDenied.restricted',
  unavailable: 'explore.joinDenied.unavailable',
  unknown: 'explore.joinDenied.unknown',
  stale: 'explore.joinDenied.stale',
  busy: 'explore.joinDenied.busy',
  'joining-disabled': 'explore.joinDenied.joining-disabled'
}

function Count({ count }: { count: ExploreCount }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  return (
    <>
      {count.state === 'complete'
        ? formatCount(count.value, i18n.language)
        : t('explore.countUnknown')}
    </>
  )
}

function RoomRow({
  room,
  onJoin,
  actionAllowed,
  stale,
  joining
}: {
  room: ExploreRoom
  onJoin: (room: ExploreRoom) => void
  /** Whether this room's Join could run once no other Join is running. */
  actionAllowed: boolean
  /** Saved results: an otherwise joinable room asks for a refresh first. */
  stale: boolean
  joining: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const detailsId = useId()
  const labelScheme = useSettingsStore((s) => s.settings.labelScheme)
  const open = actionAllowed && room.action.state === 'available'
  const enabled = open && !joining
  // While a Join runs, a room that is otherwise open keeps keyboard focus
  // (aria-disabled): a disabled button would drop it to the page. A room that
  // can't be joined anyway stays disabled, as it is when nothing runs.
  const waiting = open && joining
  // The shared resolver, so a room reads exactly like the same access type
  // anywhere else in the app.
  const pill = instancePillFor({ type: room.access, opennessUnknown: false }, labelScheme)
  const region = regionLabelKey(room.platform, room.region)
  const language = room.spokenLanguage
    ? languageTagLabel(room.spokenLanguage, i18n.language || 'en')
    : null
  const details = [
    room.instanceCategory,
    ...room.instanceVibes,
    region === null ? null : t(region),
    language === null ? null : t('explore.room.language', { language }),
    room.groupName
  ].filter((part): part is string => part !== null)
  const disabledLabel = joining
    ? t('explore.joinDenied.busy')
    : enabled
      ? null
      : room.action.state === 'disabled'
        ? t(denialKey[room.action.reason])
        : stale
          ? t('explore.joinDenied.stale')
          : t('explore.joinDenied.unavailable')
  return (
    <li className="flex min-w-0 items-center justify-between gap-[var(--space-3)] rounded-[13px] border border-[var(--border)] bg-[var(--control-fill)] p-[var(--space-3)]">
      <div id={detailsId} className="min-w-0">
        {room.instanceTitle ? (
          <p className="truncate text-sm font-semibold text-[var(--text)]">{room.instanceTitle}</p>
        ) : null}
        <div
          className={`flex flex-wrap items-center gap-[var(--space-2)] ${room.instanceTitle ? 'mt-[var(--space-1)]' : ''}`}
        >
          {/* The same tier-colored pill as every other instance surface. */}
          <InstancePill label={t(pill.labelKey)} tier={pill.tier} />
          <span className="text-xs text-[var(--text-dim)]">
            <Count count={room.occupancy} />
            {room.capacity === null ? '' : ` / ${formatCount(room.capacity, i18n.language)}`}
          </span>
        </div>
        {details.length > 0 ? (
          <p className="mt-[var(--space-1)] truncate text-xs text-[var(--text-dim)]">
            {details.join(' · ')}
          </p>
        ) : null}
        {room.instanceDescription ? (
          <p className="mt-[var(--space-1)] line-clamp-2 text-xs text-[var(--text-dim)]">
            {room.instanceDescription}
          </p>
        ) : null}
      </div>
      <div className="shrink-0">
        <button
          type="button"
          disabled={!enabled && !waiting}
          aria-disabled={waiting || undefined}
          title={disabledLabel ?? undefined}
          aria-describedby={detailsId}
          onClick={() => {
            if (enabled) onJoin(room)
          }}
          // An open Join wears the same green as the friend card's and the hot
          // sheet's; a room that can't be joined stays neutral.
          className={`rounded-[10px] border border-transparent bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-2)] text-sm font-semibold text-[var(--text)] ${enabled ? 'hover:brightness-110' : ''} focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] disabled:cursor-default disabled:text-[var(--text-faint)] aria-disabled:cursor-default aria-disabled:text-[var(--text-faint)] motion-safe:transition-[filter]`}
          style={enabled ? JOIN_STYLE : undefined}
        >
          {enabled ? t('drawer.join') : disabledLabel}
        </button>
      </div>
    </li>
  )
}

interface WorldActions {
  onJoin: (room: ExploreRoom) => void
  joining?: boolean
  onRefresh?: () => void
  joinFailureFor?: (room: ExploreRoom) => JoinFeedback | null
}

/** The sheet of a world in Explore, Search and the lists: its rooms and Join. */
export default function ExploreWorldSheet({
  snapshot,
  image,
  onClose,
  ...actions
}: {
  snapshot: ExploreWorldSnapshot | null
  image?: string
  onClose: () => void
} & WorldActions): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <BottomSheet
      item={snapshot}
      itemKey={({ world }) => `${world.platform}:${world.worldId}`}
      label={({ world }) =>
        t('explore.sheetAria', { world: world.name, platform: PLATFORM_NAMES[world.platform] })
      }
      collapsed={{ minHeight: '0px', maxHeight: '55vh' }}
      onClose={onClose}
    >
      {(shown, expanded) => (
        <WorldDetails snapshot={shown} image={image} expanded={expanded} {...actions} />
      )}
    </BottomSheet>
  )
}

function WorldDetails({
  snapshot,
  image,
  expanded,
  onJoin,
  joining = false,
  onRefresh,
  joinFailureFor
}: {
  snapshot: ExploreWorldSnapshot
  image?: string
  expanded: boolean
} & WorldActions): React.JSX.Element {
  const { t } = useTranslation()
  const { world, rooms, status, updatedAt } = snapshot
  const [failedImage, setFailedImage] = useState<string | null>(null)
  // The rooms turn into saved results by themselves, even with nothing new.
  const [expired, setExpired] = useState<number | null>(null)
  useEffect(() => {
    if (updatedAt === null) return
    const timer = setTimeout(
      () => setExpired(updatedAt),
      Math.max(0, updatedAt + FRESH_MS - Date.now())
    )
    return () => clearTimeout(timer)
  }, [updatedAt])
  const isStale = snapshot.isStale || (updatedAt !== null && expired === updatedAt)

  // A failed Join's message sits under the room list; bring it into view so
  // it isn't left below the fold of a long list.
  const joinFailure =
    rooms.map((room) => joinFailureFor?.(room) ?? null).find((reason) => reason !== null) ?? null
  const failureRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (joinFailure !== null) reveal(failureRef.current)
  }, [joinFailure])

  const failed = status === 'error' || status === 'unavailable'
  // "Saved results" only describes rooms that are on screen; an error or an
  // empty list keeps its own line, and Refresh stays available beside it.
  const showStaleNote = isStale && rooms.length > 0 && !failed
  const statusLine =
    status === 'loading'
      ? t('explore.loadingRooms')
      : status === 'error'
        ? t('explore.roomsError')
        : status === 'unavailable'
          ? t('explore.roomsUnavailable')
          : status === 'ready' && rooms.length === 0
            ? t(snapshot.roomsComplete ? 'explore.noVisibleRooms' : 'explore.incompleteRooms')
            : null
  return (
    // Sixteen pixels at the sides, as its cards have.
    <div className="px-[var(--space-2)]">
      {/* The cards' neutral fill holds the picture's place, so a picture that
          arrives late never pushes the rooms and Join down. */}
      <div
        data-testid="explore-sheet-picture"
        className={`w-full overflow-hidden rounded-[13px] bg-[var(--surface-hover)] motion-safe:transition-[height] motion-safe:duration-[220ms] ${
          expanded ? 'h-[220px]' : 'h-[120px]'
        }`}
      >
        {image && failedImage !== image ? (
          <img
            src={image}
            alt=""
            className="h-full w-full object-cover"
            onError={() => setFailedImage(image)}
          />
        ) : null}
      </div>
      {/* The star follows the name (favorites, owner 2026-11-01); its panel
          lines up under the whole title row. */}
      <div className="relative mt-[var(--space-3)] flex min-w-0 flex-wrap items-center gap-x-[var(--space-1)] pr-[var(--space-8)]">
        <h2
          className="min-w-0 max-w-[calc(100%-32px)] truncate text-xl font-bold text-[var(--text)]"
          title={world.name}
        >
          {world.name}
        </h2>
        <WorldFavoriteStar world={world} />
      </div>
      <div className="mt-[var(--space-1)]">
        <HomeWorldControl
          platform={world.platform}
          worldRef={world.worldRef}
          worldId={world.worldId}
          worldName={world.name}
          leading={<PlatformPill platform={world.platform} />}
        />
      </div>
      {world.platform === 'vrchat' ? (
        <div className="mt-[var(--space-2)]">
          <WorldRatingControl worldRef={world.worldRef} worldName={world.name} />
        </div>
      ) : null}
      {showStaleNote || (isStale && onRefresh) ? (
        <div className="mt-[var(--space-1)] flex items-center gap-[var(--space-2)]">
          {showStaleNote ? (
            <p className="text-xs text-[var(--text-dim)]">{t('explore.stale')}</p>
          ) : null}
          {onRefresh ? (
            <button
              type="button"
              onClick={onRefresh}
              className="text-xs text-[var(--text)] underline"
            >
              {t('common.refresh')}
            </button>
          ) : null}
        </div>
      ) : null}
      {expanded ? (
        <div className="mt-[var(--space-4)]">
          <WorldFacts snapshot={snapshot} />
        </div>
      ) : null}
      <h3 className="mt-[var(--space-4)] text-sm font-semibold text-[var(--text)]">
        {t('explore.visiblePublicRooms')}
      </h3>
      {statusLine === null ? null : (
        <p
          className={`mt-[var(--space-2)] text-sm ${failed ? 'text-[var(--error)]' : 'text-[var(--text-dim)]'}`}
        >
          {statusLine}
        </p>
      )}
      {rooms.length > 0 ? (
        <ul className="mt-[var(--space-2)] grid gap-[var(--space-2)]">
          {rooms.map((room) => (
            <RoomRow
              key={room.roomId}
              room={room}
              onJoin={onJoin}
              actionAllowed={
                status === 'ready' &&
                !isStale &&
                room.platform === world.platform &&
                room.worldId === world.worldId
              }
              stale={isStale}
              joining={joining}
            />
          ))}
        </ul>
      ) : null}
      {joinFailure !== null ? (
        <p
          ref={failureRef}
          role="status"
          className={`mt-[var(--space-2)] text-xs ${joinFailure === 'in-game' || joinFailure === 'invite' ? 'text-[var(--text-dim)]' : 'text-[var(--error)]'}`}
        >
          {t(ROOM_JOIN_TEXT[joinFailure])}
        </p>
      ) : null}
      {!snapshot.roomsComplete && rooms.length > 0 ? (
        <p className="mt-[var(--space-2)] text-xs text-[var(--text-dim)]">
          {t('explore.partialRooms')}
        </p>
      ) : null}
    </div>
  )
}

function WorldFacts({ snapshot }: { snapshot: ExploreWorldSnapshot }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const { world, rooms, updatedAt } = snapshot
  const notShown = t('common.notShown')
  const count = (value: number): string => formatCount(value, i18n.language)
  // The world's own details arrive with its rooms; until then, and for a
  // field the platform doesn't give, the line reads "Not shown".
  const about = snapshot.about ?? null
  // ChilloutVR sets the size per room, so its rooms speak for the world when
  // they all agree.
  const sizes = new Set(rooms.flatMap(({ capacity }) => (capacity === null ? [] : [capacity])))
  const size = about?.capacity ?? (sizes.size === 1 ? [...sizes][0] : null)
  const regions = new Set(
    rooms.flatMap(({ platform, region }) => {
      const key = regionLabelKey(platform, region)
      return key === null ? [] : [t(key)]
    })
  )
  const link = shareLink({ kind: 'world', platform: world.platform, worldId: world.worldId })
  const facts: SheetFact[] = [
    { label: t('explore.more.creator'), value: about?.creator ?? notShown },
    { label: t('sheet.description'), value: about?.description ?? notShown, multiline: true },
    { label: t('explore.more.tags'), value: about?.tags.join(t('listSeparator')) || notShown },
    { label: t('explore.more.capacity'), value: size == null ? notShown : count(size) },
    {
      label: t('explore.more.people'),
      value:
        world.activity.state === 'complete'
          ? count(world.activity.value)
          : t('explore.unknownCount')
    },
    {
      label: t('explore.more.regions'),
      value: [...regions].join(t('listSeparator')) || notShown
    },
    {
      label: t('explore.more.checked'),
      value:
        updatedAt === null
          ? notShown
          : new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' }).format(
              new Date(updatedAt)
            )
    },
    {
      label: t('explore.more.worldId'),
      value: world.worldId,
      mono: true,
      copyLink:
        link === null
          ? undefined
          : { link, ariaLabel: t('copyLink.worldAria', { world: world.name }) }
    }
  ]
  return <SheetFacts heading={t('explore.more.heading')} facts={facts} />
}
