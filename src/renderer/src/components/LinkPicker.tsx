import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { LinkedProfile } from '@shared/linkedProfiles'
import { PLATFORM_NAMES, type Friend, type Platform } from '@shared/types'
import { compareNames } from '../utils/compareNames'
import { friendKey } from '../utils/friendKey'
import { matches } from '../utils/splitByMatch'
import { Avatar } from './Avatar'
import PlatformPill from './PlatformPill'
import SmallButton from './SmallButton'

/** The friends on one platform, to choose the one who is the same person. */
export default function LinkPicker({
  platform,
  friends,
  people,
  onPick,
  onBack
}: {
  platform: Platform
  friends: readonly Friend[]
  /** Everyone linked already. */
  people: readonly LinkedProfile[]
  onPick: (friend: Friend) => void
  onBack: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const byName = useMemo(
    () => [...friends].sort((a, b) => compareNames(a.displayName, b.displayName)),
    [friends]
  )
  const found = byName.filter(({ displayName }) => matches(displayName, search.trim()))
  // A list can have thousands of friends. Only those in sight are drawn.
  const scroller = useRef<HTMLDivElement>(null)
  // eslint-disable-next-line react-hooks/incompatible-library
  const list = useVirtualizer<HTMLDivElement, HTMLLIElement>({
    count: found.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 58,
    getItemKey: (index) => friendKey(found[index]!),
    gap: 8,
    overscan: 6,
    initialRect: { width: 0, height: 420 }
  })
  return (
    <div className="flex flex-col gap-[var(--space-3)]">
      <p className="text-[13px]">
        {t('linking.manage.choose', { platform: PLATFORM_NAMES[platform] })}
      </p>
      <label className="text-[12px] text-[var(--text-dim)]">
        {t('friends.searchPlaceholder')}
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="w-full rounded-control border border-[var(--border)] bg-[var(--control-fill)] px-[var(--space-2-5)] py-[var(--space-2)] text-[13px] text-[var(--text)]"
        />
      </label>
      <div ref={scroller} className="max-h-[45vh] overflow-y-auto">
        <ul
          aria-label={t('shell.nav.friends')}
          className="relative"
          style={{ height: list.getTotalSize() }}
        >
          {list.getVirtualItems().map(({ index, key, start }) => {
            const friend = found[index]!
            return (
              <li
                key={key}
                ref={list.measureElement}
                data-index={index}
                aria-posinset={index + 1}
                aria-setsize={found.length}
                className="absolute left-0 top-0 w-full"
                style={{ transform: `translateY(${start}px)` }}
              >
                <SmallButton
                  className="flex w-full items-center gap-[var(--space-2)] text-left"
                  onClick={() => onPick(friend)}
                >
                  <Avatar friend={friend} variant="row" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{friend.displayName}</span>
                    {people.some(
                      ({ friendIds }) => friendIds[platform] === friend.platformUserId
                    ) && (
                      <span className="block text-[11px] text-[var(--text-dim)]">
                        {t('linking.manage.linkedCandidate')}
                      </span>
                    )}
                  </span>
                  <PlatformPill platform={platform} />
                </SmallButton>
              </li>
            )
          })}
        </ul>
      </div>
      {found.length === 0 && (
        <p className="text-[13px] text-[var(--text-dim)]">{t('linking.manage.noMatches')}</p>
      )}
      <SmallButton onClick={onBack}>{t('linking.manage.back')}</SmallButton>
    </div>
  )
}
