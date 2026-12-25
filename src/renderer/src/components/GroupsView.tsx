/**
 * Groups page (owner, 2026-10-31). The groups the user belongs to on VRChat
 * and ChilloutVR, in one grid sorted by name so neither platform leads. A
 * group opens a sheet with its code, member count, the user's role and its
 * description. View only: nothing here joins, leaves or changes a group. Data
 * loads when the page opens and on Refresh, never on a timer.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommunityGroup } from '@shared/community'
import { PLATFORM_NAMES } from '@shared/types'
import { useMyGroups, useRefreshMyGroups } from '../queries/community'
import { useFriendsStore, shownPlatforms } from '../stores/friends'
import { usePageSources } from '../hooks/usePageSources'
import BottomSheet from './BottomSheet'
import { CommunityNotices, CommunityTile, TileGrid } from './CommunityParts'
import PlatformPill from './PlatformPill'
import RefreshButton from './RefreshButton'
import SheetBanner from './SheetBanner'
import { SheetAbout, SheetFacts } from './SheetFacts'
import SmallHeading from './SmallHeading'

const ROLE_KEYS: Record<NonNullable<CommunityGroup['role']>, string> = {
  owner: 'groups.role.owner',
  member: 'groups.role.member'
}

export default function GroupsView(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const shown = shownPlatforms(useFriendsStore((state) => state.platformFilter))
  const vrc = useMyGroups('vrchat', shown.includes('vrchat'))
  const cvr = useMyGroups('chilloutvr', shown.includes('chilloutvr'))
  const { sources, loaded, settled } = usePageSources(vrc, cvr)
  const { groups, anyIncomplete, anyReady } = useMemo(() => {
    const ready = [loaded.vrchat, loaded.chilloutvr].filter((answer) => answer !== null)
    const collator = new Intl.Collator(i18n.language, { sensitivity: 'base', numeric: true })
    return {
      groups: ready
        .flatMap((result) => result.groups)
        .sort((a, b) => collator.compare(a.name, b.name) || a.platform.localeCompare(b.platform)),
      anyIncomplete: ready.some((result) => !result.complete),
      anyReady: ready.length > 0
    }
  }, [loaded.vrchat, loaded.chilloutvr, i18n.language])
  // With nothing to list yet, the section (its count and "no groups" line)
  // waits for every shown platform, so one platform's empty answer never
  // reads as none at all while the other is still loading.
  const showList = anyReady && (groups.length > 0 || settled)

  const refreshGroups = useRefreshMyGroups()
  const [refreshing, setRefreshing] = useState(false)
  const refreshable = sources.filter(({ query }) => query.isEnabled)
  const refresh = (): void => {
    setRefreshing(true)
    void Promise.allSettled(refreshable.map(({ platform }) => refreshGroups(platform))).finally(
      () => setRefreshing(false)
    )
  }

  const [selected, setSelected] = useState<CommunityGroup | null>(null)
  const members = (group: CommunityGroup): string | null =>
    group.memberCount === null
      ? null
      : t('groups.members', {
          count: group.memberCount,
          formatted: new Intl.NumberFormat(i18n.language).format(group.memberCount)
        })

  return (
    <div>
      <div className="mb-[var(--space-4)] flex items-center justify-between gap-[var(--space-3)]">
        <p className="text-sm text-[var(--text-dim)]">{t('groups.hint')}</p>
        <RefreshButton
          busy={refreshing || refreshable.some(({ query }) => query.isFetching)}
          disabled={refreshable.length === 0}
          onRefresh={refresh}
        />
      </div>

      <CommunityNotices sources={sources} />

      {showList ? (
        <section aria-label={t('groups.heading')}>
          <SmallHeading as="h2">
            {t('groups.heading')}
            <span className="ml-[var(--space-2)] normal-case tracking-normal text-[var(--text-dim)]">
              {t('groups.count', { count: groups.length })}
            </span>
          </SmallHeading>
          {groups.length === 0 ? (
            <p className="text-sm text-[var(--text-dim)]">{t('groups.empty')}</p>
          ) : (
            <TileGrid min={220}>
              {groups.map((group) => (
                <CommunityTile
                  key={`${group.platform}:${group.groupId}`}
                  platform={group.platform}
                  title={group.name}
                  // Every tile names the group the same way (its code, or its
                  // size); groups the user owns say so in front of it.
                  detail={
                    [
                      ...(group.role === 'owner' ? [t(ROLE_KEYS.owner)] : []),
                      group.code ?? members(group)
                    ]
                      .filter((part): part is string => part !== null && part !== '')
                      .join(' · ') || null
                  }
                  imageUrl={group.imageUrl}
                  bannerUrl={group.bannerUrl}
                  shape="icon"
                  onOpen={() => setSelected(group)}
                  ariaLabel={t('groups.openAria', {
                    name: group.name,
                    platform: PLATFORM_NAMES[group.platform]
                  })}
                />
              ))}
            </TileGrid>
          )}
          {anyIncomplete ? (
            <p className="mt-[var(--space-2)] text-xs text-[var(--text-dim)]">
              {t('groups.partial')}
            </p>
          ) : null}
        </section>
      ) : null}

      <GroupSheet group={selected} onClose={() => setSelected(null)} />
    </div>
  )
}

function GroupSheet({
  group,
  onClose
}: {
  group: CommunityGroup | null
  onClose: () => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const notShown = t('common.notShown')
  return (
    <BottomSheet
      item={group}
      itemKey={({ platform, groupId }) => `${platform}:${groupId}`}
      label={({ platform, name }) =>
        t('groups.sheetAria', { name, platform: PLATFORM_NAMES[platform] })
      }
      collapsed={{ minHeight: '360px', maxHeight: '72vh' }}
      onClose={onClose}
    >
      {(
        { platform, groupId, name, code, description, imageUrl, bannerUrl, memberCount, role },
        expanded
      ) => {
        const icon = { url: imageUrl, rendition: 'original' } as const
        return (
          <>
            <SheetBanner
              // The banner its tile already showed, so opening a group asks for nothing new.
              picture={bannerUrl === null ? icon : { url: bannerUrl, rendition: 'picture' }}
              fallback={bannerUrl === null ? undefined : icon}
              hasFace
              height={expanded ? 'h-[240px]' : 'h-[132px]'}
              title={name}
              pills={[
                <PlatformPill key="platform" platform={platform} />,
                ...(role === null ? [] : [t(ROLE_KEYS[role])])
              ]}
            />
            <SheetAbout
              description={description}
              facts={[
                { label: t('groups.code'), value: code ?? notShown },
                {
                  label: t('groups.memberCount'),
                  value:
                    memberCount === null
                      ? notShown
                      : new Intl.NumberFormat(i18n.language).format(memberCount)
                },
                {
                  label: t('groups.yourRole'),
                  value: role === null ? notShown : t(ROLE_KEYS[role])
                }
              ]}
            />
            {expanded ? (
              <SheetFacts
                heading={t('sheet.moreHeading')}
                facts={[{ label: t('groups.groupId'), value: groupId, mono: true }]}
              />
            ) : null}
          </>
        )
      }}
    </BottomSheet>
  )
}
