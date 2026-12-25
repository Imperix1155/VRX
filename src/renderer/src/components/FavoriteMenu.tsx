import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { canAddToGroup, type GameFavoriteWriteFailure } from '@shared/gameFavorites'
import { PLATFORM_NAMES, type Platform } from '@shared/types'
import type { SaveFailure } from '../queries/accountLists'
import {
  setGameFavorite,
  useGameFavorites,
  type GameFavoriteTarget,
  type GameFavoritesState
} from '../queries/gameFavorites'
import { useUiStore } from '../stores/ui'
import { FavoriteStarButton, StarGlyph } from './FavoriteStar'
import SmallPanel, { type PanelPlacement } from './SmallPanel'

export interface LocalStar {
  on: boolean
  /** False while signed out: there is no list to put it on. */
  writable: boolean
  /** Said when that list holds no more. */
  fullText: string
  toggle: () => Promise<SaveFailure | null>
}

/**
 * The favorite star and the small panel it opens (owner, 2026-11-01): a star
 * kept only in VRX, and the favorite groups in the user's own VRChat or
 * ChilloutVR account, as VRCX's and CVRX's pickers show them. The star is
 * filled while the item is starred anywhere.
 */
export default function FavoriteMenu({
  name,
  local,
  games,
  placement
}: {
  /** The friend's or world's name, for the star's accessible name. */
  name: string
  local: LocalStar
  /** One entry per game account the item belongs to. */
  games: readonly GameFavoriteTarget[]
  /** `above` in the footer of friend details, where the star is round like the
   *  bell beside it; `below` in the title of a world's sheet. */
  placement: PanelPlacement
}): React.JSX.Element {
  const { t } = useTranslation()
  const states: Record<Platform, GameFavoritesState> = {
    vrchat: useGameFavorites('vrchat'),
    chilloutvr: useGameFavorites('chilloutvr')
  }
  const inGame = games.some((target) => groupsOf(states[target.platform], target).length > 0)
  const on = local.on || inGame

  return (
    <SmallPanel
      label={t('favorites.menu.heading')}
      icon={
        <span className="favorite-star" data-on={on} aria-hidden="true">
          <StarGlyph on={on} />
        </span>
      }
      placement={placement}
      className="w-[300px] max-w-[calc(100vw-48px)]"
      button={(toggle) => (
        <FavoriteStarButton
          {...toggle}
          round={placement === 'above'}
          on={on}
          aria-label={t(on ? 'favorites.menu.labelOn' : 'favorites.menu.labelOff', { name })}
          title={t('favorites.menu.hint')}
        />
      )}
    >
      <LocalSection local={local} />
      {games.map((target) => (
        <GameSection
          key={`${target.platform}:${target.kind === 'friend' ? target.friendId : target.world.worldId}`}
          target={target}
          state={states[target.platform]}
        />
      ))}
    </SmallPanel>
  )
}

function groupsOf(state: GameFavoritesState, target: GameFavoriteTarget): readonly string[] {
  const favorites = state.favorites
  if (!favorites) return []
  return target.kind === 'friend'
    ? (favorites.friends[target.friendId] ?? [])
    : (favorites.worlds[target.world.worldId] ?? [])
}

function LocalSection({ local }: { local: LocalStar }): React.JSX.Element {
  const { t } = useTranslation()
  const save = useMutation({ mutationFn: () => local.toggle() })
  return (
    <section className="flex flex-col gap-[var(--space-1)]">
      <h4 className="text-[11.5px] font-semibold text-[var(--text-dim)]">
        {t('favorites.menu.vrx')}
      </h4>
      <ChoiceRow
        on={local.on}
        disabled={!local.writable}
        busy={save.isPending}
        name={t('favorites.menu.vrxStar')}
        note={null}
        onToggle={() => save.mutate()}
      />
      {save.data && (
        <Failure>{save.data === 'full' ? local.fullText : t('common.saveFailed')}</Failure>
      )}
    </section>
  )
}

const FAILURE_KEYS: Partial<Record<GameFavoriteWriteFailure, string>> = {
  full: 'favorites.menu.groupFull',
  'other-group': 'favorites.menu.oneGroup',
  'rate-limited': 'favorites.menu.slowDown',
  off: 'favorites.menu.off'
}

function GameSection({
  target,
  state
}: {
  target: GameFavoriteTarget
  state: GameFavoritesState
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const client = useQueryClient()
  const save = useMutation({
    mutationFn: ({ groupKey, on }: { groupKey: string; on: boolean }) =>
      setGameFavorite(client, target, groupKey, on)
  })
  if (state.state === 'hidden' || state.state === 'not-authenticated') return null
  const platformName = PLATFORM_NAMES[target.platform]
  const current = groupsOf(state, target)
  const favorites = state.favorites

  let body: React.ReactNode
  if (state.state === 'loading') {
    body = <Note>{t('favorites.menu.loading', { platform: platformName })}</Note>
  } else if (state.state === 'off') {
    body = (
      <>
        <Note>{t('favorites.menu.offNote')}</Note>
        <button
          type="button"
          onClick={() => useUiStore.getState().openSettings('behavior')}
          className="self-start rounded-pill px-[var(--space-1)] text-[12px] font-semibold text-[var(--text)] hover:bg-[var(--surface-hover)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-dim)]"
        >
          {t('shell.nav.settings')} <span aria-hidden="true">→</span>
        </button>
      </>
    )
  } else if (!favorites) {
    body = (
      <>
        <Note>{t('favorites.menu.loadFailed', { platform: platformName })}</Note>
        <button
          type="button"
          onClick={() => void state.refresh()}
          className="self-start rounded-pill px-[var(--space-1)] text-[12px] font-semibold text-[var(--text)] hover:bg-[var(--surface-hover)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-dim)]"
        >
          {t('common.retry')}
        </button>
      </>
    )
  } else {
    const groups = favorites.groups[target.kind]
    body =
      groups.length === 0 ? (
        <Note>{t('favorites.menu.noGroups', { platform: platformName })}</Note>
      ) : (
        <>
          <ul className="flex flex-col gap-[2px]">
            {groups.map((group, index) => {
              const inGroup = current.includes(group.key)
              const addable = canAddToGroup(favorites, current, group)
              return (
                <li key={group.key}>
                  <ChoiceRow
                    on={inGroup}
                    disabled={!inGroup && !addable}
                    busy={save.isPending}
                    name={group.name ?? t('favorites.unnamedGroup', { number: index + 1 })}
                    note={
                      group.capacity === null
                        ? String(group.count)
                        : t('favorites.menu.count', {
                            count: group.count,
                            capacity: group.capacity
                          })
                    }
                    onToggle={() => save.mutate({ groupKey: group.key, on: !inGroup })}
                  />
                </li>
              )
            })}
          </ul>
          {favorites.oneGroupPerItem && current.length > 0 && (
            <Note>{t('favorites.menu.oneGroup')}</Note>
          )}
        </>
      )
  }

  return (
    <section className="flex flex-col gap-[var(--space-1)]" data-game-favorites={target.platform}>
      <h4 className="text-[11.5px] font-semibold text-[var(--text-dim)]">
        {t('favorites.menu.game', { platform: platformName })}
      </h4>
      {body}
      {save.data && <Failure>{t(FAILURE_KEYS[save.data] ?? 'common.saveFailed')}</Failure>}
    </section>
  )
}

function Note({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <p className="text-[12px] leading-snug text-[var(--text-dim)]">{children}</p>
}

function Failure({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <p role="alert" className="text-[11.5px] text-[var(--text-dim)]">
      {children}
    </p>
  )
}

/** A group (or the VRX star) as a check row: a ticked box, never color alone. */
function ChoiceRow({
  on,
  disabled,
  busy,
  name,
  note,
  onToggle
}: {
  on: boolean
  /** Can't be chosen at all (signed out, or a group it can't join). */
  disabled: boolean
  /** A save is under way: presses wait, and focus stays on the row. */
  busy: boolean
  name: string
  note: string | null
  onToggle: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      // Not `disabled` while saving: that drops keyboard focus to the page.
      aria-disabled={busy || undefined}
      onClick={() => {
        if (!busy) onToggle()
      }}
      data-favorite-choice=""
      className="favorite-choice flex w-full items-center gap-[var(--space-2)] rounded-[9px] px-[var(--space-2)] py-[5px] text-left text-[13px] text-[var(--text)] hover:bg-[var(--surface-hover)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-dim)] disabled:opacity-50 disabled:hover:bg-transparent aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent"
    >
      <span
        aria-hidden="true"
        className="favorite-choice-box grid h-[16px] w-[16px] flex-none place-items-center rounded-[5px] border text-[11px] font-bold"
      >
        {on ? '✓' : ''}
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {note !== null && (
        <span className="flex-none text-[11.5px] tabular-nums text-[var(--text-dim)]">{note}</span>
      )}
    </button>
  )
}
